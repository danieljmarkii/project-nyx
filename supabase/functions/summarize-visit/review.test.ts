// Every counterexample the two reviewers broke the first build with (CUL-3024, pass 1),
// pinned so each fix stays fixed. Adversarial B1 to B8 and the privacy findings 1 to 3.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, docRow, fakeClient, fakeModel, type FakeState, jpeg, PET, request, scene, VISIT } from './fake.testutil.ts'
import { COPY, drawSummary, isCallGap, fillsDose, fillsLength, fillsRecheck, GAP_ANY_MEDICINE } from './draw.ts'
import { scanCallConditions } from './scan.ts'
import { widen } from './text.ts'
import { redactFile, screensFile, type StoredLine, validateModelOutput } from './validate.ts'
import { carriesMetadata } from './sources.ts'
import { NOV14_NOTES, SEP16_FAITHFUL, SEP16_NOTES } from './visits.testutil.ts'

// deno-lint-ignore no-explicit-any
type Json = any

function drawNotes(notes: string, model: unknown) {
  const v = validateModelOutput(model, notes, [])
  return drawSummary({
    lines: v.lines, notes, notesRead: true, questionsRead: false, questions: [],
    filesRead: [], filesLeftOut: [], visitedAt: '2026-09-16', reason: null, petName: 'Nyx',
  })
}

Deno.test('B2 · a fragment that also appears in the owner\'s own question binds to the vet\'s instruction', () => {
  const notes = "My question: what if she's still vomiting next week?\nVet: if she's still vomiting next week, call us today."
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: "if she's still vomiting next week" }] })
  assertEquals(s.headline.text, "Vet: if she's still vomiting next week, call us today.")
})

Deno.test('B3 · "p.m." and "e.r." never cut a call clock', () => {
  const t = "Call before 5 p.m. today if she hasn't peed. Next."
  const w = widen(t, 0, 13, false)
  assertEquals(t.slice(w.start, w.end), "Call before 5 p.m. today if she hasn't peed.")
  const t2 = 'If she collapses go to the e.r. right away. Food as normal.'
  const w2 = widen(t2, 0, 10, false)
  assertEquals(t2.slice(w2.start, w2.end), 'If she collapses go to the e.r. right away.')
})

Deno.test('B4 · a strength, a concentration, a recheck interval, an illness history, a negation or another medicine never fills a gap', () => {
  assertEquals(fillsDose('Pred 5 mg tabs', 'Pred'), false)
  assertEquals(fillsDose('Metacam 1.5mg/ml', 'Metacam'), false)
  assertEquals(fillsDose('Pred 5 mg once daily', 'Pred'), true)
  assertEquals(fillsLength('Clavamox twice a day. Recheck in 2 weeks.', 'Clavamox'), false)
  assertEquals(fillsLength('Vomiting for 3 days so Cerenia once a day.', 'Cerenia'), false)
  assertEquals(fillsLength('No Metacam for 5 days.', 'Metacam'), false)
  assertEquals(fillsLength('Motozol once a day and Pred for 10 days.', 'Motozol'), false)
  assertEquals(fillsLength('Motozol for 14 days.', 'Motozol'), true)
  assertEquals(fillsRecheck('Ran bloods, results back in 2 days.'), false)
  assertEquals(fillsRecheck('Come back in 2 weeks if still itchy'), false)
  assertEquals(fillsRecheck('Recheck in 2 weeks.'), true)
})

Deno.test('B5 · an opinion labelled as a call never leads; a call sentence carrying an opinion leads from its call clause', () => {
  const mis = drawNotes(SEP16_NOTES, { lines: [{ kind: 'call', source: 'notes', quote: "wasn't very concerned about this loss" }] })
  assert(!mis.headline.text.includes('concerned'))
  assert(!JSON.stringify(mis.card).includes('concerned'))
  assert(mis.gaps!.items.includes(COPY.gapCallMentioned))

  const notes = "The vet wasn't worried about the murmur, but call if she gets winded."
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'call if she gets winded' }] })
  assertEquals(s.headline.text, 'but call if she gets winded.')
  assertEquals(notes.slice((s.headline.pointer as Json).start, (s.headline.pointer as Json).end), s.headline.text)
  assert(!JSON.stringify(s.card).includes('worried'))
})

Deno.test('B6 · appetite, urination, breathing and "be seen" call shapes are matched', () => {
  for (const t of [
    "If she hasn't eaten by tomorrow, take her in.",
    "If she doesn't eat for 24 hours we need to see her.",
    'If she refuses food, she needs to be seen today.',
    'If he is straining in the litter box, go straight to the after-hours clinic.',
    'Sooner if she has trouble breathing.',
  ]) assert(scanCallConditions(t).length > 0, t)
})

Deno.test('B6 · a "Call if:" list is one call, bullets and all', () => {
  const notes = 'Plan below.\nCall if:\n- not eating for 24 hrs\n- blood in vomit\nOther stuff.'
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'Call if:' }] })
  assertEquals(s.headline.text, 'Call if:\n- not eating for 24 hrs\n- blood in vomit')
})

Deno.test('B7 · an opinion keeps a caveat opened by "However"', () => {
  const notes = "She wasn't concerned about the murmur. However, it should be rechecked at the next visit. Food as needed."
  const s = drawNotes(notes, { lines: [{ kind: 'opinion', source: 'notes', quote: "wasn't concerned about the murmur" }] })
  assertEquals(s.noted[0].text, "She wasn't concerned about the murmur. However, it should be rechecked at the next visit.")
})

Deno.test('B8a · visit 2: the owner\'s worries labelled as findings are refused, and the empty line stands', () => {
  const s = drawNotes(NOV14_NOTES, { lines: [
    { kind: 'found', source: 'notes', quote: 'Vomiting continues on rabbit only.' },
    { kind: 'found', source: 'notes', quote: 'Is this much vomiting normal?' },
    { kind: 'decided', source: 'notes', quote: 'Should we run more tests?' },
  ] })
  assertEquals(s.found, [])
  assertEquals(s.decided, [])
  assertEquals(s.empty, COPY.empty)
})

Deno.test('B8b · a dosing line with no medicine label still opens a medicine gap', () => {
  const s = drawNotes(SEP16_NOTES, { lines: [{ kind: 'decided', source: 'notes', quote: 'Pred. 10d full strength dose then taper.' }] })
  assert(s.gaps!.items.includes(GAP_ANY_MEDICINE))
})

Deno.test('B8d · a call widened past the cap keeps the words the model pointed at', () => {
  const notes = 'word '.repeat(500) + 'if she is still coughing give us a call ' + 'word '.repeat(10)
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'if she is still coughing give us a call' }] })
  // Starts at the words pointed at (no clause break before them), runs on to the sentence
  // end, and stays within the cap: verbatim, never cut before the call.
  assert(s.calls[0].text.startsWith('if she is still coughing give us a call'))
  assert(s.calls[0].text.length <= 2000)
  assert(notes.includes(s.calls[0].text))
})

Deno.test('residual · a file call keeps its threshold and its clock through the screens', () => {
  const v = validateModelOutput({ lines: [
    { kind: 'call', source: 'file', file: 1, quote: 'Call if temp over 103.5 (39.7 C) tonight' },
    { kind: 'call', source: 'file', file: 1, quote: 'If not better in 2 days dr Lee wants a call' },
    { kind: 'call', source: 'file', file: 1, quote: 'Call 555-010-0199 if vomiting continues' },
  ] }, null, [{ index: 1, document_id: 'd' }])
  assertEquals(v.lines.map((l: StoredLine) => l.quote), [
    'Call if temp over 103.5 (39.7 C) tonight',
    'If not better in 2 days dr Lee wants a call',
    'Call [removed: check the paper] if vomiting continues',
  ])
})

// ── The privacy findings ─────────────────────────────────────────────────────

const KEY = `${PET}/${DOC}.jpg`
const READ_ALL = { notes: true, questions: true, document_ids: [DOC] }
function withPhoto(): FakeState {
  return scene({ notes: SEP16_NOTES, documents: [docRow({ id: DOC })], storage: { [KEY]: { raw: jpeg('raw v1'), transformed: jpeg('stripped v1') } } })
}
async function call(state: FakeState, body: unknown) {
  const m = fakeModel(SEP16_FAITHFUL)
  const res = await makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl: m.fetchImpl })(request(body))
  return await res.json() as Json
}

Deno.test('privacy 1 · a Storage blip on read keeps the summary and says the file could not be read', async () => {
  const state = withPhoto()
  await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  state.flaky = new Set([KEY])
  assertEquals(await call(state, { action: 'read', visit_id: VISIT }), { ok: false, reason: 'file_unreadable' })
  assertEquals(state.tables.vet_visit_summaries.length, 1)
})

Deno.test('privacy 2 · bytes replaced during the model call leave the earlier summary untouched', async () => {
  const state = withPhoto()
  state.tables.vet_visit_summaries = [{ vet_visit_id: VISIT, pet_id: PET, lines: [], manifest: {}, marker: 'earlier' }]
  // Downloads 1 and 2 are the raw read and the transform; the swap lands before the pre-write check.
  state.afterDownload = (_p, n) => { if (n === 2) state.storage[KEY] = { raw: jpeg('raw v2'), transformed: jpeg('stripped v2') } }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.reason, 'source_gone')
  assertEquals(state.tables.vet_visit_summaries[0].marker, 'earlier')
  assert(!state.calls.some((c) => c.table === 'vet_visit_summaries' && c.op === 'upsert'))
})

Deno.test('privacy 3 · the post-commit check deletes only the version this request wrote', async () => {
  const s2 = withPhoto()
  // Downloads per request: 1 raw, 2 transform, 3 the pre-write hash, 4 the post-write hash.
  // The bytes change right after 3 (so the write goes ahead), and before the delete another
  // phone writes a newer version of the summary.
  s2.afterDownload = (_p, n) => {
    if (n === 3) s2.storage[KEY] = { raw: jpeg('raw v3'), transformed: jpeg('stripped v3') }
    if (n === 4) {
      const row = s2.tables.vet_visit_summaries[0]
      if (row) row.updated_at = '2099-01-01T00:00:00.000Z'
    }
  }
  const r2 = await call(s2, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r2.reason, 'source_gone')
  assertEquals(s2.tables.vet_visit_summaries.length, 1, 'the newer version is kept')
  const del = s2.calls.find((c) => c.table === 'vet_visit_summaries' && c.op === 'delete')!
  assert(del.filters.some(([op, col]) => op === 'eq' && col === 'updated_at'), 'the delete names a version')

  // Without the newer write, the same race deletes this request's own row.
  const s3 = withPhoto()
  s3.afterDownload = (_p, n) => { if (n === 3) s3.storage[KEY] = { raw: jpeg('raw v3'), transformed: jpeg('stripped v3') } }
  assertEquals((await call(s3, { action: 'summarize', visit_id: VISIT, read: READ_ALL })).reason, 'source_gone')
  assertEquals(s3.tables.vet_visit_summaries.length, 0)
})

Deno.test('residual · a transform that hands back metadata is refused, never sent', async () => {
  const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 1, 2, 3])
  assert(carriesMetadata(exif))
  assert(!carriesMetadata(jpeg('plain pixels')))
  const state = withPhoto()
  state.storage[KEY] = { raw: jpeg('raw'), transformed: exif }
  const r = await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
  assertEquals(r.reason, 'file_unreadable')
  assertEquals(state.rpcs.length, 0)
})

Deno.test('residual · an unexpected throw is a logged code, never the runtime\'s own error print', async () => {
  const res = await makeHandler({ clients: () => { throw new Error('PLANT-SECRET') } })(request({ action: 'read', visit_id: VISIT }))
  assertEquals(await res.json(), { ok: false, reason: 'failed' })
  assertEquals(res.status, 500)
})

Deno.test('privacy pass 2 · a platform fault ("Tenant not found", a bare 400) is never "gone"', async () => {
  for (const err of [
    { message: 'Tenant not found', statusCode: '404' },
    { message: 'Bucket not found', statusCode: '404' },
    { message: 'Bad Request', statusCode: '400' },
  ]) {
    const state = withPhoto()
    await call(state, { action: 'summarize', visit_id: VISIT, read: READ_ALL })
    const admin = fakeClient(state)
    // deno-lint-ignore no-explicit-any
    ;(admin as any).storage.from = () => ({ download: () => Promise.resolve({ data: null, error: err }) })
    const res = await makeHandler({ clients: () => ({ user: fakeClient(state), admin }) })(request({ action: 'read', visit_id: VISIT }))
    assertEquals(await res.json(), { ok: false, reason: 'file_unreadable' })
    assertEquals(state.tables.vet_visit_summaries.length, 1, err.message)
  }
})

Deno.test('privacy pass 2 · phone numbers in any country\'s shape are screened; measured thresholds are kept', () => {
  for (const q of [
    'Si vomita, llame al 912 345 678', 'Llame al 91 234 56 78', 'Call +33 1 42 68 53 00 if worse',
    'Ring 0412 345 678 if worse', 'Call 07700 900123 if worse', 'call 5551234 if worse', 'Call (555)123-4567',
  ]) assert(screensFile(q), q)
  assert(!screensFile('Call if temp over 103.5 (39.7 C) tonight'))
  assert(!screensFile('Give 2.5 ml twice a day for 14 days'))
})

Deno.test('privacy pass 2 · metadata is found by structure: JPEG XMP, WebP EXIF, PNG text', () => {
  const xmp = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x68, 0x74, 0x74, 0x70, 0x3a, 0x2f, 0xff, 0xda, 0, 2])
  assert(carriesMetadata(xmp))
  const clean = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 1, 2, 0xff, 0xda, 0, 2, 9, 9])
  assert(!carriesMetadata(clean))
  const webp = new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBPEXIF\x04\x00\x00\x00abcd')
  assert(carriesMetadata(webp))
})

// ── Adversarial pass 2 (the cap): every regression and open class, pinned ─────

Deno.test('pass 2 R1 · a call the model labelled stays the headline even with no pattern match or a "no reason"', () => {
  for (const q of [
    'If she vomits for no reason, call us.',
    "Call if she's had nothing to drink all day.",
    "If her resting breathing rate goes over 40, we want to hear from you.",
  ]) {
    const s = drawNotes(q, { lines: [{ kind: 'call', source: 'notes', quote: q }] })
    assertEquals(s.headline.text, q, q)
    assert(!s.gaps!.items.some(isCallGap), q)
  }
  const q = "Don't need to wait for the recheck: go to the ER if she collapses."
  const s = drawNotes(q, { lines: [{ kind: 'call', source: 'notes', quote: q }] })
  assertEquals(s.headline.text, q)
})

Deno.test('pass 2 R2 · a condition with an ordinary clinical word keeps its whole sentence on the card', () => {
  for (const q of [
    "If the ear doesn't look good in a week, call us.",
    "If her gums aren't pink and healthy, go to the ER.",
    "If she isn't acting normal by Friday, bring her in.",
  ]) {
    const s = drawNotes(q, { lines: [{ kind: 'call', source: 'notes', quote: q }] })
    assertEquals(s.headline.text, q, q)
    assertEquals(s.card.callQuote, q, q)
  }
})

Deno.test('pass 2 R3 · lowercase notes keep their sentences; I8 holds', () => {
  const notes = "lungs sound good. vet wasn't worried about the weight. call if she's still coughing after 10d."
  const s = drawNotes(notes, { lines: [
    { kind: 'call', source: 'notes', quote: "call if she's still coughing after 10d" },
    { kind: 'opinion', source: 'notes', quote: "vet wasn't worried about the weight" },
  ] })
  assertEquals(s.headline.text, "call if she's still coughing after 10d.")
  assertEquals(s.noted[0].text, "vet wasn't worried about the weight.")
  assert(!JSON.stringify(s.card).includes('worried'))
})

Deno.test('pass 2 R4 · a plan above an "After the visit:" list is never dropped', () => {
  const notes = 'Pred. 10d full strength dose then taper.\nCall if worse.\nAfter the visit:\n- she ate dinner'
  const s = drawNotes(notes, { lines: [{ kind: 'decided', source: 'notes', quote: 'Pred. 10d full strength dose then taper.', medicine: 'Pred' }] })
  assertEquals(s.decided.length, 1)
  assert(s.gaps!.items.includes('Pred: the dose'))
  assertEquals(s.empty, null)
})

Deno.test('pass 2 S1 · an owner question without "?" never takes the vet\'s instruction\'s place', () => {
  const notes = "My question was what to do if she's still vomiting next week.\nVet: if she's still vomiting next week, call us today."
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: "if she's still vomiting next week" }] })
  assertEquals(s.headline.text, "Vet: if she's still vomiting next week, call us today.")
})

Deno.test('pass 2 S2 · pills, a bracket, a supply, a results call and an errand fill nothing; an unlabelled drug opens a gap', () => {
  assertEquals(fillsDose('Pred 5 mg pills', 'Pred'), false)
  assertEquals(fillsDose('Pred 5mg (tablets)', 'Pred'), false)
  assertEquals(fillsDose('Clavamox 14 tablets dispensed', 'Clavamox'), false)
  assertEquals(fillsDose('Motozol 15 ml bottle', 'Motozol'), false)
  assertEquals(fillsDose('Pred 1 tablet twice a day', 'Pred'), true)
  assertEquals(fillsRecheck('Follow-up call in 2 days with results.'), false)
  assertEquals(fillsRecheck('Come in on Monday to pick up the cleaner.'), false)
  const s = drawNotes('Steroid for coughing. Pred.', { lines: [{ kind: 'decided', source: 'notes', quote: 'Steroid for coughing. Pred.' }] })
  assert(s.gaps!.items.includes(GAP_ANY_MEDICINE))
})

Deno.test('pass 2 S3 · bring her back, can\'t pee, we want to know, and a list after a blank line', () => {
  for (const t of [
    "If she can't keep food down tomorrow, bring her back.",
    "If he can't pee within 12 hours, get him over here.",
    'If there\'s blood in her urine, we want to know.',
  ]) assert(scanCallConditions(t).length > 0, t)
  const notes = 'Call if:\n\n- hiding under the bed\n- pale gums'
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: 'Call if:' }] })
  assertEquals(s.headline.text, notes)
})

Deno.test('pass 2 S4 · a reassurance before the call sentence never reaches the headline', () => {
  const notes = 'The vet was happy with her weight. Call if she stops eating.'
  const s = drawNotes(notes, { lines: [{ kind: 'call', source: 'notes', quote: notes }] })
  assertEquals(s.headline.text, 'Call if she stops eating.')
  const murmur = "The vet wasn't worried about the murmur, but call if she gets winded."
  const m = drawNotes(murmur, { lines: [{ kind: 'call', source: 'notes', quote: 'call if she gets winded' }] })
  assertEquals(m.headline.text, 'but call if she gets winded.')
})

Deno.test('pass 2 residuals · a weight threshold survives the screens; a mid-line "?" keeps a vet line; Sep 16 draws no extra gap', () => {
  const v = validateModelOutput({ lines: [{ kind: 'call', source: 'file', file: 1, quote: 'Call if her weight drops below 8.25 lbs.' }] }, null, [{ index: 1, document_id: 'd' }])
  assertEquals(v.lines[0].quote, 'Call if her weight drops below 8.25 lbs.')
  const n = drawNotes('Pred 5 mg (or 2.5?) once daily.', { lines: [{ kind: 'decided', source: 'notes', quote: 'Pred 5 mg (or 2.5?) once daily.', medicine: 'Pred' }] })
  assertEquals(n.decided.length, 1)
  const sep = drawNotes(SEP16_NOTES, SEP16_FAITHFUL)
  assert(!sep.gaps!.items.includes(GAP_ANY_MEDICINE))
})

Deno.test('a word that is also a domain ending, after a missing space, never cuts words out of a call line (CUL-3029)', () => {
  const quote = 'Call us if she is not better.Clinic closes at six.'
  assert(!screensFile(quote), quote)
  // A real link is still screened whole, its host included.
  assert(screensFile('Book at www.synthetic-clinic.test or ring'))
  // Endings that are words are screened as a web address writes them.
  for (const q of [
    'book at portal.happypaws.clinic tonight', 'sunnyvets.ie or happypaws.health', 'mybooking.pets/abc', 'see x.hospital',
    'Book at PORTAL.HAPPYPAWS.CLINIC tonight, call us', 'Call us, Portal.Happypaws.Clinic', 'HAPPYPAWS.CLINIC/BOOK',
    'Visit Happypaws.Clinic', 'ER: 247.clinic', 'or 24-7.clinic', 'see 4paws.Clinic', 'ask 1stVet.Clinic', 'try 247vets.Care', 'visit HAPPYPAWS.CLINIC', 'happypaws.Clinic/book', 'book at portal.happypaws.Clinic',
  ]) {
    assert(screensFile(q), q)
  }
  assert(redactFile('Book at www.synthetic-clinic.test now').indexOf('synthetic') < 0)
  // A measured value in a call line keeps its number, glued to the next word or not.
  for (const q of [
    'Call if her temp is over 103.5 F', 'Call if her temp is over 103.5F.Dog may pant.', 'Call if over 39.7C.CLINIC open late.',
    'Call if not better in 10d.Health check after.', 'Give 2.5mg.Care: call us if vomiting persists.', 'Call if temp over 103.5.Dog may pant.',
  ]) {
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('a web address that starts like a measurement is screened, and the measurement keeps its number (CUL-3062)', () => {
  // PM ruling a: keep the measurement, cut only what follows it.
  for (const [q, out] of [
    ['Call 24hr.com if she vomits', 'Call 24hr[removed: check the paper] if she vomits'],
    ['ER line: 7days.vet', 'ER line: 7days[removed: check the paper]'],
    ['or try 24hr.hospital tonight', 'or try 24hr[removed: check the paper] tonight'],
    ['book 24hr.com/er now', 'book 24hr[removed: check the paper] now'],
    ['ER: 24HR.CLINIC', 'ER: 24HR[removed: check the paper]'],
    ['or 24hr.happypaws.clinic', 'or 24hr[removed: check the paper]'],
    // A host glued to a bare decimal by a missing space: the decimal stays, the host goes.
    ['Call if temp 103.5.happypaws.clinic', 'Call if temp 103.5[removed: check the paper]'],
    ['Call if temp 103.5.happypaws.com/book', 'Call if temp 103.5[removed: check the paper]'],
    // A lowercase word ending after a measure is cut; the number stays.
    ['call if over 40c.dog may pant', 'call if over 40c[removed: check the paper] may pant'],
    // A whole number glued to a host keeps its number.
    ['Call if temp over 103.happypaws.clinic', 'Call if temp over 103[removed: check the paper]'],
    ['1,103.5.happypaws.com', '1,103.5[removed: check the paper]'],
    // A comma, a lost space: a host that starts with a letter is never a number's fraction.
    ['Open 9-5,happypaws.com', 'Open 9-5,[removed: check the paper]'],
    ['Mon-Fri 9-5,happypaws.com/book', 'Mon-Fri 9-5,[removed: check the paper]'],
    ['Call if over 103.5,happypaws.com', 'Call if over 103.5,[removed: check the paper]'],
    ['Call ER,103.5.happypaws.com', 'Call ER,103.5[removed: check the paper]'],
    ['Open 9-5,4paws.com', 'Open 9-5,[removed: check the paper]'],
    ['Open 9-5,24hrvet.com', 'Open 9-5,[removed: check the paper]'],
    // A number glued to letters that are no unit is never shown shortened: it goes whole.
    // A glued tablet count is a measure, so it keeps its dose (CUL-3065).
    ['Give 0.5tab.dog if vomiting', 'Give 0.5tab[removed: check the paper] if vomiting'],
    ['temp over 103.5e.com', 'temp over [removed: check the paper]'],
    // A whole number and one ending is a web address, cut whole (CUL-3029).
    ['ER: 247.clinic', 'ER: [removed: check the paper]'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // A threshold glued to the next sentence keeps its number and its words.
  for (const q of [
    'Call if her temp is over 103.5F.Dog may pant.', 'Call if over 39.7C.CLINIC open late.',
    'Call if not better in 10d.Health check after.', 'Give 2.5mg.Care: call us if vomiting persists.',
    'Call if temp over 103.5.Dog may pant.', 'Recheck in 7days.Then call us.',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('the web address shapes the paperwork screen let through are screened; a threshold keeps its number (CUL-3065)', () => {
  for (const [q, out] of [
    // A word ending host after clinic hours and a lost space.
    ['Open 9-5,4paws.clinic', 'Open 9-5,[removed: check the paper]'],
    ['Open 9-5,4paws.Clinic', 'Open 9-5,[removed: check the paper]'],
    // Letters glued in front of a measure: the whole label goes, never its prefix.
    ['Call happy24hr.com now', 'Call [removed: check the paper] now'],
    ['Call happy24hr.com/book now', 'Call [removed: check the paper] now'],
    // An OCR space after the dot.
    ['call 24hr. com tonight', 'call 24hr[removed: check the paper] tonight'],
    ['see happypaws. com', 'see [removed: check the paper]'],
    // Endings on neither list before, that no English or Spanish word shares, in lowercase.
    ['see happypaws.xyz', 'see [removed: check the paper]'],
    ['book at portal.happypaws.br/book tonight', 'book at [removed: check the paper] tonight'],
    ['Happypaws.fr', '[removed: check the paper]'],
    // An underscore in a label.
    ['see happy_paws.com', 'see [removed: check the paper]'],
    ['see portal.happy_paws.clinic', 'see [removed: check the paper]'],
    // The host after a threshold goes; the threshold stays. What follows the last ending is kept
    // (PM ruling, CUL-3067): it is not followable alone, and it may be a condition.
    ['Call if temp 103.5.happypaws.com.evil/book', 'Call if temp 103.5[removed: check the paper].evil/book'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // A threshold glued to the next sentence keeps its number and its words.
  for (const q of [
    'Call if her temp is over 103.5F.Dog may pant.', 'Call if over 39.7C.CLINIC open late.',
    'Call if not better in 10d.Health check after.', 'Give 2.5mg.Care: call us if vomiting persists.',
    'Give 0.5tab.Dog if vomiting', 'Call if temp over 103.5.Dog may pant.',
    // The accepted residual: a Capitalised word ending after a measure reads as a sentence.
    'ER 24hr.Clinic',
    // Missing spaces and abbreviations an unlisted ending must never cut.
    'Call if not better.then call us', 'give q12h.then recheck', 'e.g.the cat', 'Recheck p.m.call us',
    'Ask vs.Dr.Lee about it', 'x-ray.then call', 'cada 12 h.de la tarde',
    // Privacy review pass 1: a list after a missing space, one-letter abbreviations, capitals.
    'Call if vomiting.blood/mucus appears', 'Call if lethargic.vomiting/diarrhea', 'CALL IF SEIZURE.COLLAPSE/PALE GUMS',
    'Call if limp.Sore/swollen', 'Call if gums pale.grey/blue', 'Call if vomiting.i.e.blood', 'Call ER if pale gums.e.g.white/grey',
    'Call if not eating by 8a.m.tomorrow', 'Give at 8a.m.call if vomits', 'Call if lethargic.vomiting.diarrhea',
    'CALL IF VOMITING. NET WEIGHT LOSS 2KG', 'CALL IF VOMITING. COM', 'Call if not eating. net weight dropped',
    // Privacy review pass 2: two missing spaces before a short word, clinical abbreviations.
    'Signs: lethargy.vomiting.or seizures, call us', 'Call if bloated.retching.or collapse', 'CALL IF VOMITING.BLOOD.IN STOOL',
    'Call if not eating.vomiting.no improvement', 'CALL IF GUMS.PALE.OR BLUE', 'Call if temp 103.5F.vomiting.blood.in stool',
    'Llamar si vomita.sangre.en heces', 'Llamar si fiebre.letargo.no come', 'Recheck in 10.days.or sooner if vomiting',
    'Call if 12.episodes.in a day', 'Call if 24.hours.no urine', 'Call if dog under 10.kg.or not eating',
    'Call if vomiting.PL low', 'Lab: Na.CH within limits', 'Call if pale.gums or ES.FR high',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // A word after a cut host, with no path, is the next sentence: it is kept.
  assertEquals(redactFile('Call 24hr.com.Then call us'), 'Call 24hr[removed: check the paper].Then call us')
  assertEquals(redactFile('Visit happypaws.com.vomiting blood needs a vet'), 'Visit [removed: check the paper].vomiting blood needs a vet')
  assertEquals(redactFile('CALL ERVETS.COM.SEIZURES ARE AN EMERGENCY'), 'CALL [removed: check the paper].SEIZURES ARE AN EMERGENCY')
  assertEquals(redactFile('Call if 103.5.happypaws.com.vomiting blood'), 'Call if 103.5[removed: check the paper].vomiting blood')
  // The symptom list after a host glued to a threshold is kept whole (CUL-3067).
  assertEquals(redactFile('Call if temp 103.5.happypaws.com.vomiting/diarrhea'), 'Call if temp 103.5[removed: check the paper].vomiting/diarrhea')
  // A tablet count never hides a phone number's or a card's digits.
  for (const q of [
    'Call 555-123-4567 tabs', 'Call 555-123-4567tabs today', 'Call 555.123.4567tabs', 'Call 5551234567tabs',
    'Call 555 123 4567tab', 'Call 555-123-4567caps', 'Card 4111 1111 1111 1111tabs',
  ]) assert(screensFile(q), q)
  assertEquals(redactFile('Call +44 20 7946 0958tabs today'), 'Call [removed: check the paper]tabs today')
})

Deno.test('a call sentence past the quote cap is cut on a space, never through a number (CUL-3029)', async () => {
  const { scanFileTexts } = await import('./validate.ts')
  for (let pad = 0; pad < 9; pad++) {
    const filler = 'fax 5550123 ok '.repeat(140)
    const text = 'x'.repeat(pad) + ' ' + filler + 'so call us if she stops eating ' + filler + 'end.'
    const lines = scanFileTexts([{ document_id: 'd', page: 1, text }], [])
    assert(lines.length >= 1, `pad ${pad}`)
    for (const l of lines) {
      // Every digit run left is a whole number the screens took out, never a cut fragment.
      assert(!/(^|[^\d])\d{1,6}([^\d]|$)/.test(l.quote), `pad ${pad}: ${l.quote.slice(0, 40)} … ${l.quote.slice(-40)}`)
    }
  }
})

Deno.test('a unit glued after a phone number never hides it; a threshold and its conversion keep both numbers (CUL-3066)', () => {
  for (const q of [
    'Call 555-123-4567 days', 'Call 555-123-4567x', 'Call 555-123-4567mg',
    'Call 555.123.4567 days', 'Call 5551234567 days', 'Call (555) 123-4567 hours', 'Call 07700 900123 days',
    // An OCR gap of any width is one run (privacy pass 1).
    'Call 555-123-' + ' '.repeat(38) + '4567 days', 'Call 555-123-' + '\n'.repeat(40) + '4567mg',
    'Call +44 20 7946 0958 hrs', 'Call 1-800-555-1234 days', 'Call 555 123 4567 mg',
    // One unbroken run ending in 0 is no ladder; a 3-3-4 phone is one whatever its separators (privacy pass 3).
    'Call 5551234560 days', 'Call 555 123-4567 days', 'Call (555) 123.4567 days', 'Call +1 555-123-4567 days',
    'Call +1 (555) 123-4567 days',
  ]) {
    assert(screensFile(q), q)
    assert(!/\d/.test(redactFile(q)), redactFile(q))
  }
  assertEquals(redactFile('Call 555-123-4567mg'), 'Call [removed: check the paper]mg')
  // A phone screened by itself leaves the measure after it held.
  assertEquals(redactFile('Call 555-123-4567 250 mg'), 'Call [removed: check the paper] 250 mg')
  // A threshold and its conversion before a duration keep their numbers (CUL-3069).
  assertEquals(redactFile('Call if temp over 103.5 (39.7) 24 hours'), 'Call if temp over 103.5 (39.7) 24 hours')
  // Every warning number stays, glued or not.
  for (const q of [
    'Call if temp over 103.5 (39.7 C) tonight', 'Call if temp over 103.5F.Dog seems weak',
    'Call if over 2.5mg.Care team on call', 'Call if no better in 10 days', 'Call if temp 103.5-104.0F',
    'Call if weight under 22.5 (10.2 kg)',
    // Ranges and doses are not phones (adversarial pass 1).
    'Call if drinks more than 500-1000 ml a day', 'Call if dose 0.125-0.25 mg', 'Call if weight under 4500-5000 g',
    'Call if 1.5-2.5 (0.7-1.1 kg)', 'Call if weight under 7.165 (3.25 kg)', 'Call if 103 104 105 F', 'Call if 2 3 4 5 6 7 8 days',
    // A conversion in brackets and a mixed list are not phones (adversarial pass 2).
    'Call if weight under 4-5 (1800-2300 g)', 'Call if she drinks 1-2 (500-1000 ml) a day', 'Call if 3-4 (1500-2000 ml)',
    'Call if 12-24 (1000 ml)', 'Call if 20-30 1000 mg', 'Call if 15 20 1500 ml', 'Call if 2 12 2500 mg', 'Call if 1 2 3 1000 ml',
    'Call if 1-2-3 1000 ml', 'Call if over 100-200 5000 g', 'Call if 1 to 2 (3-4) 1000 ml',
    // Round groups are a measure, whatever their shape (PM ruling A).
    'Call if dose 250 500 1000 mg', 'Call if weight under 15000-20000 g', 'Call if 12000 15000 ml',
    'Call if 10 100 1000 mg', 'Call if 100 200 3000 ml',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('a warning number beside a long run, a two-place decimal or a date keeps its number; a phone beside it is still screened (CUL-3069)', () => {
  for (const q of [
    // A two-place decimal is a dose or a temperature unless money is near it.
    'Call if dose 0.25-0.50 mg', 'Call if 1.25-2.5 mg', 'Call if 103.50 (39.72 C)', 'Call if 39.72 (103.50 F)', 'Call if 103.55-104.05F',
    // A threshold run with its conversion is held whole before the phone screen counts it.
    'Call if 9-10 (4000-4500 g)', 'Call if 103-104 (39.4-40 C)', 'Call if 25-50 (1000 kcal)', 'Call if 500 1000 1500 ml',
    'Call if temp over 103.5 (39.7) 24 hours',
    // A date never runs into the duration after it.
    'Call if not better by 12 09 2026 2 days', 'Recheck 2026-12-15 or 3 days', 'Recheck 12.15.2026, 3 days', 'Recheck 12/09/2026',
    // Lists and endings that are words keep their words.
    'Llamar si vomita.de noche', 'cada 12h.de la tarde', 'Call if 2x.or/3x', 'GIVE 800 MCG ONCE',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // An amount near money is still screened whole.
  for (const [q, out] of [
    ['Total 45.00 call us', '[removed: check the paper] call us'], ['Exam fee: 85.50', 'Exam fee: [removed: check the paper]'], ['Paid $120.00', '[removed: check the paper]'], ['45.00 USD', '[removed: check the paper]'],
    // A decimal before a phone is a threshold: the phone goes, the number stays (CUL-3070).
    ['Call if over 103.5 555-123-4567 days', 'Call if over 103.5 [removed: check the paper] days'],
    ['Call if 103.5 (555) 123-4567 days', 'Call if 103.5 [removed: check the paper] days'],
    // A phone before a conversion leaves the conversion held.
    ['Call 555-123-4567 (39.7 C)', 'Call [removed: check the paper] (39.7 C)'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
})

Deno.test('phone number shapes the paperwork screen let through are screened (CUL-3070)', () => {
  for (const q of [
    // Separators: en and em dashes, slashes and commas in a 3-3-4, underscores, bars, middle dots.
    'Call 555–123–4567', 'Call 555—123—4567 days', 'Call 555/123/4567 days', 'Call 555,123,4567 mg', 'Call 555_123_4567',
    'Call 555|123|4567', 'Call 555·123·4567', 'Call 555–123–4567 days',
    // Any script's digits, and an OCR "l" for a 1.
    'Call ５５５-１２３-４５６７', 'Call ٥٥٥-١٢٣-٤٥٦٧ days', 'Call 555-l23-4567', 'Call 555-123-4O67 days',
    // A toll-free vanity number.
    'Call 1-800-PET-MEDS', 'Call 800-PET-MEDS today', 'Call 1-888-VETCARE',
    // A two-group local number with a unit: a group not ending in 0 is a phone (PM ruling A, CUL-3066).
    'Call 555-1234 days', 'Call 555 1234 2 days', 'Call 555–1234 mg',
    // A trailing decimal no longer hides a phone; French two-digit groups.
    'Call 555-123-4567.5 days', 'Call 01.23.45.67.89 days', 'Call 01 23 45 67 89 days',
  ]) {
    assert(screensFile(q), q)
    assert(!/[\d٥١٢٣٤٦٧５１２３４６７]/.test(redactFile(q).replace(/\b2 days\b/, '')), `${q} => ${redactFile(q)}`)
  }
  // Round groups stay a range (PM ruling A); the phone screen's existing keeps hold.
  for (const q of ['Call if drinks more than 500-1000 ml a day', 'Call if weight under 4500-5000 g', 'Call if 1000-1500 ml']) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('web address shapes the paperwork screen let through are screened; a bare 24hr.Clinic is kept (CUL-3065)', () => {
  for (const [q, out] of [
    // PM ruling C: a path or another dot makes it a web address.
    ['Book 24hr.Clinic/book', 'Book 24hr[removed: check the paper]'], ['Book 24hr.Clinic.com', 'Book 24hr[removed: check the paper]'],
    // Letters glued in front of the measure make it a label.
    ['Call happy24hr.Clinic', 'Call [removed: check the paper]'], ['Call vet24hr.Health', 'Call [removed: check the paper]'],
    // Endings on no list before.
    ['see happypaws.shop', 'see [removed: check the paper]'], ['see happypaws.online', 'see [removed: check the paper]'], ['see happypaws.dev', 'see [removed: check the paper]'],
    ['see happypaws.qq', 'see [removed: check the paper]'], ['see portal.happypaws.qq', 'see [removed: check the paper]'],
    ['see 4paws.de', 'see [removed: check the paper]'], ['see happy-paws.es', 'see [removed: check the paper]'], ['see happypaws.de/book', 'see [removed: check the paper]'],
    ['see Happypaws.FR', 'see [removed: check the paper]'],
    // Spaced and lookalike dots.
    ['see happypaws. net', 'see [removed: check the paper]'], ['see happypaws .com', 'see [removed: check the paper]'], ['see happypaws. COM', 'see [removed: check the paper]'],
    ['see happypaws.\ncom', 'see [removed: check the paper]'], ['see happypaws。com', 'see [removed: check the paper]'], ['see happypaws[.]com', 'see [removed: check the paper]'],
    ['see happypaws . com', 'see [removed: check the paper]'], ['see happypaws(dot)com', 'see [removed: check the paper]'],
    // A host glued to a phone's last group never takes digits the phone screen counts.
    ['Call 555 123 4567.com', 'Call [removed: check the paper].com'], ['Call 555 123 4567dog.com', 'Call [removed: check the paper]'],
    ['Call 555 123 4567.Dog', 'Call [removed: check the paper].Dog'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  for (const q of [
    // PM ruling C: the bare form reads as a missing space.
    'ER 24hr.Clinic', 'Call if not better in 10d.Health check after.',
    // Lab shorthand and sentences after a broken dot.
    'Lab: Na.CH within limits', 'Call if vomiting.PL low', 'Call if not eating. net weight dropped', 'CALL IF VOMITING. COM',
    'Call if 10.de noche',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('review pass 1 · warning numbers and words the first build cut are kept; the leaks it opened are screened (CUL-3069, CUL-3070, CUL-3065)', () => {
  for (const q of [
    // Adversarial pass 1: unit-less decimal ranges and conversions, litres, Spanish sentences after a
    // missing space, clinical abbreviations before a slash, round slash ladders, dosing words, doses
    // near a money word, and a weight's conversion.
    'Normal temp 100.5–102.5. Call if above 103.', 'Call if temp ≥ 103.5 – 104.5', 'Call if temp 103.5·104.0',
    'Call if temp 103.5 | 104.0 | 105.0', 'Call if temp over 103.5 (39.7)', 'Call if temp 101.5-102.5 (38.6-39.2)',
    'Call if temp >39.5 (103.1) on 12/15/2026 or 3 days', 'Call if drinks more than 1.5l-2l a day', 'Llame si bebe más de 1l-2l al día',
    'Llame si no come en 24horas.Es una emergencia en gatos.', 'Llamar si no come en 2-3dias.Es grave',
    'Llamar si tiene diarrea post-operatoria.Es urgente', 'Call if vomiting more than 2x.GI/diarrhea signs',
    'Recheck in 2wks.UA/urine culture, call if straining', 'Call if glucose 250/300/1000', 'GIVE 800 TID THEN',
    'Next dose due 0.25 tab', 'Call if weight drops below 5-6 lb (2268-2722 g)',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // A dose after a money word keeps its number and the word (CUL-3077).
  assertEquals(redactFile('Call if total dose exceeds 2.50'), 'Call if total dose exceeds 2.50')
  for (const [q, out] of [
    // Privacy pass 1: amounts in other currencies and further from their money word.
    ['Call if worse. Consult 45,00 €', 'Call if worse. Consult [removed: check the paper]'], ['Call us 45.00$', 'Call us [removed: check the paper]'],
    ['Call us. CHF 45.00', 'Call us. [removed: check the paper]'], ['Call us. Consult ₹450.00', 'Call us. Consult [removed: check the paper]'],
    ["Call us. Total for today's visit 120.00", "Call us. Total for today's visit [removed: check the paper]"], ['Fee 45.00-60.00', 'Fee [removed: check the paper]'],
    // A bracketed area code is no conversion; a date never hides the phone before it; sixteen round digits are a card's.
    ['Call +351 (21) 234-567 days', 'Call [removed: check the paper] days'], ['Call 030—12 12 2034', 'Call [removed: check the paper]'], ['Call +12 12 2034', 'Call [removed: check the paper]'],
    ['Call 5550 1230 4560 7890 days', 'Call [removed: check the paper] days'],
    // An OCR letter beside a space, a lowercase o, and hyphen lookalikes.
    ['Call 555 l23 4567', 'Call [removed: check the paper]'], ['Call 555-1o3-4567', 'Call [removed: check the paper]'], ['Call 555‐123‐4567', 'Call [removed: check the paper]'],
    ['Call 555−123−4567 days', 'Call [removed: check the paper] days'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
})

Deno.test('review pass 2 · warning numbers and words kept, leaks closed (CUL-3069, CUL-3070, CUL-3065)', () => {
  for (const q of [
    // Adversarial pass 2: hyphen lookalikes in ranges and dates, Spanish "o" after a phone, a vanity
    // pair of words, clinical shorthand before a slash, Spanish durations glued to a sentence, money
    // words in clinical text, a range followed by a count, spaced decimal lists, an OCR degree sign.
    'Call if temp 103.5‑104.5 persists', 'Call if temp 103.5−104.5 persists', 'Call if weight drops to 9‑10 (4000‑4500 g)',
    'Recheck on 12‑09‑2026', 'GIVE 800 ONE TIME ONLY', 'GIVE 800 NOW THEN', 'Call if 3d.pu/pd worsens', 'Call if 2d.bp/hr high',
    'Si no come en 24horas.es una emergencia', '24horas.de lo contrario llame', 'Call Bill if glucose drops under 3.50 mmol/L',
    'Pay attention if she drinks over 1.50 L/day', 'Calcium deposit: call if calcium above 12.50', 'Call if INR rises above 2.50',
    'Call if PCV 15.00 Rs', 'Call if 103.5–104.5 3 or more times', '100.5–102.5/24h',
    'Call if 103.5 | 104.5 | 3 readings', 'Call if temps 103.5 104.0 105.0 F', 'Call if over 103.5-104.5oF',
    // Privacy pass 2: thresholds after a money word, and a range with money elsewhere in the quote.
    'Pay attention: call if fever above 103.50', 'Call if the amount she drinks exceeds 1.50', 'Bill: no. Call if potassium below 3.50',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  assertEquals(redactFile('Call if total dosage exceeds 2.50'), 'Call if total dosage exceeds 2.50')
  assertEquals(redactFile('total food intake drops below 0.50 cup'), 'total food intake drops below 0.50 cup')
  for (const [q, out] of [
    ['Llame al 555 123 4567 o 39.5', 'Llame al [removed: check the paper] o 39.5'], ['Llame al 555 123 4567 o 3 dias sin comer', 'Llame al [removed: check the paper] o 3 dias sin comer'],
    ['Call if drinks 2l 555-123-4567', 'Call if drinks 2l [removed: check the paper]'], ['Call if >1.5l-2l 555-123-4567', 'Call if >1.5l-2l [removed: check the paper]'],
    ['Paid $85.00. Call if temp 101.5-102.5', '[removed: check the paper]. Call if temp 101.5-102.5'],
    ['Exam $85.00; call if fever 103.5 (39.7)', 'Exam [removed: check the paper]; call if fever 103.5 (39.7)'],
    // A phone before a bracketed note, and a falling 4-4 phone; ranges always rise.
    ['Emergency line 6123-4567 (24 hours)', 'Emergency line [removed: check the paper]24 hours)'], ['Call 6123-4567 days or nights', 'Call [removed: check the paper] days or nights'],
    ['Book at HAPPYPAWS.ES/citas', 'Book at [removed: check the paper]'], ['see 4paws.DE', 'see [removed: check the paper]'], ['see 4PAWS.DE', 'see [removed: check the paper]'],
    ['Call 1-800-THE-VETS', 'Call [removed: check the paper]'], ['Call 1-800-FOR-PAWS', 'Call [removed: check the paper]'],
    ['Call if worse. 0.5-123.4567', 'Call if worse. [removed: check the paper]'], ['Invoice: Temperament assessment 85.50', 'Invoice: Temperament assessment [removed: check the paper]'],
    ['Consult ₹450', 'Consult [removed: check the paper]'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
})

Deno.test('a warning keeps its money word, a whole number before its conversion, a step list and a decimal before an unknown phone shape (CUL-3077)', () => {
  // The four instances.
  for (const q of [
    'Call if total dose exceeds 2.50', 'Call if weight under 2500 (5.51)', 'Call if 12 14 16 18 20 hours',
    // A schedule keeps its numbers (PM ruling A, CUL-3077).
    'Call if 12, 14, 16, 18, 20 hours', 'Recheck at 6 12 18 24 30 36 hours',
    // Neighbours of each: no amount after a money word, a conversion with a unit or a range, a comma list.
    'Call if total T4 above 4.0', 'Paid in full. Call if temp over 103', 'Call if total protein over 9.5',
    'Call if weight under 2500 (5.51 lb)', 'Call if 2500 (5.51-6.61) tonight',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  for (const [q, out] of [
    // A decimal before a phone shape no window knows keeps its number; the phone is still screened.
    ['Call if over 103.5 91 234 56 78 days', 'Call if over 103.5 [removed: check the paper] days'],
    ['Call if over 103.5 91 234 56 78', 'Call if over 103.5 [removed: check the paper]'],
    // Money words with an amount after them are still cut, with the amount.
    ['Total 45.00 call us', '[removed: check the paper] call us'], ['Paid $120.00', '[removed: check the paper]'],
    ["Call us. Total for today's visit 120.00", "Call us. Total for today's visit [removed: check the paper]"],
    ['Invoice no 4471, call if worse', '[removed: check the paper] 4471, call if worse'],
    // A bracket of a whole number is an area code, never a conversion; a dash joins a decimal to a phone.
    ['Call +351 (21) 234-567 days', 'Call [removed: check the paper] days'], ['Call if worse. 0.5-123.4567', 'Call if worse. [removed: check the paper]'],
    // A dotted phone in a bracket is never a conversion: three places, a leading zero, or digits after it
    // (adversarial pass 1).
    ['Call 5551 (234.567)', 'Call [removed: check the paper])'], ['Call +39 (02.123) 4567', 'Call [removed: check the paper]'], ['Call 0412 (34.56)', 'Call [removed: check the paper])'],
    ['Call 91 (234.56) 78', 'Call [removed: check the paper]'], ['Call 91 (234.56) 78 days', 'Call [removed: check the paper] days'],
    // A threshold's decimal is short, and a date after it is screened (privacy pass 1).
    ['Card 4111.111 1111 1111', 'Card [removed: check the paper]'], ['Call 39.5 20 12 2019', 'Call [removed: check the paper]'],
    // A "+" before a schedule-shaped run makes it a phone; a step past twelve, an uneven step, a falling
    // list or mixed separators are left to the phone screen.
    ['Call +47 48 49 50 51 days', 'Call [removed: check the paper] days'], ['Call 10 34 58 82 106 days', 'Call [removed: check the paper] days'],
    ['Call 21 23 26 28 30 days', 'Call [removed: check the paper] days'], ['Call 20 18 16 14 12 hours', 'Call [removed: check the paper] hours'],
    ['Call 12 14 16-18 20 hours', 'Call [removed: check the paper] hours'],
    // A phone's label before a schedule-shaped run makes it a phone (the rescreen, CUL-3087).
    ['Tlf 47 48 49 50 51 hours', 'Tlf [removed: check the paper] hours'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
})

Deno.test('the schedule hold reads a list that only rises or only falls, by a small step or in multiples, never after a "+" (CUL-3077, CUL-3087)', async () => {
  const { holdsStepList, STEP_LIST_HOLD } = await import('./validate.ts')
  assertEquals(STEP_LIST_HOLD, true)
  for (const r of [
    '12 14 16 18 20', '12, 14, 16, 18, 20', '10 12 14 16 18 20 22 24', '6 12 18 24 30 36',
    // A taper, a schedule in multiples, an uneven doubling and a hyphenated list (CUL-3087).
    '20 18 16 14 12', '25 20 15 10 5', '24 48 72 96 120', '6 12 24 48 72', '7 14 21 28', '12-14-16-18-20', '100 105 110 115',
  ]) assert(holdsStepList(r, false), r)
  for (const [r, plus] of [
    // A "+" before the run is a country code.
    ['47 48 49 50 51', true],
    // A step past twelve that is no multiple, an uneven step, a list that turns, mixed separators, a group of
    // four digits, a phone's four pairs.
    ['10 34 58 82 106', false], ['21 23 26 28 30', false], ['20 18 19 14 12', false], ['12 14,16 18 20', false], ['0047 48 49 50', false],
    ['12 34 56 78', false], ['912 345 678', false],
  ] as const) assert(!holdsStepList(r, plus), r)
})

Deno.test('review pass 2 · a "+" across a wide gap, money before a conversion and a quote at the cap (CUL-3077)', async () => {
  for (const [q, out] of [
    // A "+" anywhere in the gap before a schedule-shaped run, or a fullwidth one, is a country code.
    ['+   47 48 49 50 51 days', '+   [removed: check the paper] days'], ['+-47 48 49 50 51 days', '+-[removed: check the paper] days'],
    ['＋47 48 49 50 51 days', '[removed: check the paper] days'],
    // Money before a conversion or a decimal makes it a price.
    ['Subtotal 120 (99.99)', '[removed: check the paper]'], ['Total 2500 (31.25)', '[removed: check the paper]'], ['Cost: 45.5 1234567', 'Cost: [removed: check the paper]'],
    // Digits after a conversion's bracket, and a trunk prefix before a phone, are a phone.
    ['47 (412.34) - 5678', '[removed: check the paper]'], ['47 (412.34). 5678 9012', '[removed: check the paper]'], ['tel 089.12 3456789', 'tel [removed: check the paper]'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // A sentence just under the cap whose redacted form is over it is cut to a window, never dropped.
  const { scanFileTexts } = await import('./validate.ts')
  const core = 'Call your vet if she vomits at 12 14 16 18 20 hours after the dose or her weight drops under 2500 (5.51) or ring 555-1234'
  for (let pad = 0; pad < 9; pad++) {
    const len = 2000 - core.length + pad
    const filler = 'she may be quiet and sleep more than usual '.repeat(60).slice(0, len - 1).replace(/\s+$/, 'x')
    const lines = scanFileTexts([{ document_id: 'd', page: 1, text: filler + ' ' + core }], [])
    assert(lines.some((l) => l.quote.includes('2500 (5.51)')), `pad ${pad}`)
  }
})

Deno.test('the rescreen keeps every number beside a clinical unit or word and marks each cut (CUL-3087)', () => {
  // Every instance on CUL-3087 keeps its words and numbers.
  for (const q of [
    'Call if total ingested is 20 mg/kg or more', 'Call if total dosing reaches 20 mg/kg', 'Call if total chocolate eaten is 1 oz',
    'Call if she vomits a total of 3 times', 'Call if total calcium 12 or higher', 'Call if loss of balance 2 or more times',
    'Call if total intake is 0.25 cup or less', 'Call if total bilirubin 0.50 or higher',
    'Call if weight under 2500-2600 (5.51-5.73)', 'Call if weight under 2 500 (5.51)',
    'Call if vomiting at 24 48 72 96 120 hours', 'Recheck at 6 12 24 48 72 hours', 'Recheck days 7 14 21 28',
    'Call if 12 14 16 18 20 h', 'Call if glucose 100 105 110 115 mg/dL', 'Call if 12-14-16-18-20 hours', 'Taper 25 20 15 10 5 mg',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // A threshold before a phone keeps its number; the phone goes, and the cut says where to look.
  for (const [q, out] of [
    ['Call if temp over 103.5. 91 234 56 78', 'Call if temp over 103.5. [removed: check the paper]'],
    ['Call if temp over 104 555-123-4567', 'Call if temp over 104 [removed: check the paper]'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
})

Deno.test('the rescreen cuts the phone, web and price shapes CUL-3078 lists; the residuals are pinned as shown (CUL-3078)', () => {
  for (const [q, out] of [
    // A phone's label makes the digits after it a phone, whatever unit follows.
    ['Call 1234-5678 days', 'Call [removed: check the paper] days'], ['Ring 99 98 97 96 days', 'Ring [removed: check the paper] days'],
    ['Call 611 622 633 days', 'Call [removed: check the paper] days'], ['Call 12 34 56 78 days', 'Call [removed: check the paper] days'],
    ['Call 612 345 678 days', 'Call [removed: check the paper] days'], ['Call 5551234 days', 'Call [removed: check the paper] days'],
    ['Call 1.5 5551234 days', 'Call [removed: check the paper] days'], ['Call 20 12 2019', 'Call [removed: check the paper]'],
    ['Call 06 12 2034', 'Call [removed: check the paper]'], ['Call 47.48.49.50.51 days', 'Call [removed: check the paper] days'],
    ['Call 47, 48, 49, 50, 51 days', 'Call [removed: check the paper] days'], ['Call 012.34 567 890 days', 'Call [removed: check the paper] days'],
    ['Call 1234-5678, 3 days', 'Call [removed: check the paper], 3 days'],
    // Shapes recognised without a label.
    ['555,1234,5678', '[removed: check the paper]'], ['912 345 678 days', '[removed: check the paper] days'],
    ['1-800-PetMeds', '[removed: check the paper]'], ['555/l23/4567', '[removed: check the paper]'],
    ['+47.48.49.50.51 days', '[removed: check the paper] days'], ['+47,48,49,50,51 days', '[removed: check the paper] days'],
    ['Fee 1.50 1234567 days', 'Fee [removed: check the paper] days'],
    ['Call if over 103.5 (91) 234 56 78 days', 'Call if over 103.5 [removed: check the paper] days'],
    ['103.5 - 91 234 56 78', '103.5 - [removed: check the paper]'], ['+44.20 7946 0958', '+44.20 [removed: check the paper]'],
    // Web addresses written with a broken, spaced or spelled-out dot, a path, or a capitals ending.
    ['see happypaws·com', 'see [removed: check the paper]'],
    ['see happypaws•com', 'see [removed: check the paper]'], ['see happypaws dot com', 'see [removed: check the paper]'],
    ['see happypaws.me/book', 'see [removed: check the paper]'], ['see happypaws.it/book', 'see [removed: check the paper]'],
    ['see HAPPYPAWS.FR', 'see [removed: check the paper]'], ['see happypaws.FR', 'see [removed: check the paper]'],
    // Amounts: a currency after a whole number, a code before one, a quantity before a bracketed amount.
    ['Consult 45 €', 'Consult [removed: check the paper]'], 
    ['Consult 45.00 kr', 'Consult [removed: check the paper]'], ['Consult CHF 45.00', 'Consult [removed: check the paper]'], ['Total 2 (45.00)', 'Total 2 ([removed: check the paper])'],
    ['Paid 1 (85.50)', 'Paid 1 ([removed: check the paper])'], ['Fee 2 (45.50) 3 x', 'Fee 2 ([removed: check the paper]) 3 x'],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // Residuals for the PM: each is a shape only a cut of a clinical number, or an unrecognised format,
  // could screen. Pinned as shown so a change to any of them is seen.
  for (const q of [
    // A schedule-shaped run with no label before it (PM ruling A on CUL-3077), and a rising 4-4 pair.
    '47 48 49 50 51 days', '1234-5678 days',
    // An amount with no money word beside it, a money word far from it, one decimal place, or a unit after it.
    // "CHF" before a whole number is congestive heart failure (adversarial pass 1).
    'Consult CHF 45',
    'Exam 85.50', 'Payment if not received by Friday: 85.00', 'Cost: 45.5', 'Charge 30 (45.50 kg)',
    // A whole number before a bracketed conversion (CUL-3077's residual); its extension is cut (CUL-3094).
    '5551 (234.56)', '91234 (567.89)', '12345 (123.45)',
    // A spaced ".vet", ".io" or ".co": at a quote's end it reads like "stops eating. vet" (adversarial pass 2).
    'see happypaws. vet', 'see happypaws .io', 'see happypaws. co',
    // A small-step run after a verb label is a phone, so this schedule goes; listed for the PM.
    // The three shapes the PM ruled kept on 2026-12-09.
    'Call 24hr.zz/x', 'see happypaws.de', 'happypaws. net or call',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('rescreen privacy pass 1 · a held number never shelters a phone, a card or a price beside it (CUL-3087)', () => {
  for (const q of [
    // A number after a comparison, or before "or more", that is part of a phone's digit run.
    'Clinic 555-123-4567 or more info', '555-123-4567 and up', 'Clinic (555) 123-4567 or more info', 'Clinic 555 123 4567 or higher',
    'Clinic 555-1234 or higher', 'Call if worse. 555 1234 or more', '+1 555 123 4567 or more', '1-800-555-1234 or more',
    'Clinic 0800 123 4567 or above', 'temp over 555 1234', 'below 555 1234', '< 555 1234 days', 'After hours up to 555 1234',
    'weight 07700 900123', 'temp over 0412 345 678', 'weight 555 123 4567', 'Card 4111 1111 1111 1111 or more',
    // Money touching a held number.
    // "Cost 45.00 or more" and "Pay 45.00 or more at desk" left this list under PM ruling a on CUL-3093: a
    // money word loses to "or more"; they are pinned as residuals in the CUL-3092 test below.
    'Deposit $150 or more', 'Owed $45 or more', 'Price up to 45,00 €',
    // A trunk prefix, and multiples at a phone's length with no round group, are no schedule; a card's two fours.
    '06 12 24 48 96 days', '06-12-24-48-96 days', '02 04 06 08 10 hours', '111 222 333 444 days', '101 202 303 404 505 days',
    '1234 5678 units', '1234 5678 oz',
  ]) {
    assert(screensFile(q), q)
    const out = redactFile(q).replace(/ or (?:more|higher|above)| and up| days| hours| units| oz/g, '')
    assert(!/\d/.test(out), `${q} => ${redactFile(q)}`)
  }
})

Deno.test('rescreen adversarial pass 1 · a schedule after a verb, a date, a lab value, a sentence and a reading series keep their numbers (CUL-3087)', () => {
  for (const q of [
    // A schedule in multiples after a verb is a time to call; a dotted or hyphenated date is a date.
    'Call at 6, 12, 24, 48 and 72 hours after the first dose', 'Call 24 48 72 96 hours after surgery if she has not eaten',
    'Phone 12 24 36 48 hours post-op', 'Call us at 6 12 24 48 hours.', 'Llame 6, 12, 24, 48 y 72 h después',
    'Call 15.12.2026 for recheck, sooner if she stops eating', 'Call 2026-12-15 if no improvement',
    // pH is no phone label; Spanish and clinical shorthand after a missing space; "vet" and "co" opening a line.
    'Urine pH 6.0, 6.5, 7.0, 7.5 recorded; call if 8.0 or higher', 'EL GATO NO COME.SE RECOMIENDA LLAMAR',
    'Llame si vomita.SE PUEDE DESHIDRATAR', 'CALL IF NOT EATING.PT MAY NEED FEEDING TUBE', 'Call if bleeding.PT above 20 sec',
    'Call if vomiting. vet 2', 'Call if not eating. vet: Dr Lee', 'Call if she stops eating. co: Dr Lee',
    // CHF is congestive heart failure before a whole number.
    'CHF 40+ breaths/min at rest: call.', 'In CHF 35 breaths per minute asleep means call.', '(CHF 30 is the limit)',
    // A reading series that only rises or only falls, a dipstick scale, litres and spaced tablets.
    'Glucose curve readings 685 512 398 mg/dL', 'Llame si la glucosa sigue en 612 450 380 mg/dl', 'Doses 800 650 500 mg',
    'Dose 625 312 156 mg', 'Call if weight keeps dropping (3450, 3380, 3315 g)', 'Weights 4500/4400/4325 g',
    'Call if urine protein is + 30/100/300 mg/dL', 'Call if she drinks a total of 1.25 L a day', 'Call if amount of water is 1.50 L or more',
    'Total water 1.25 L per day', 'Call if total ingested 2.50 tablets or more', "Call if she won't eat.it/drink.it at all",
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // An opening bracket left alone by a cut goes with it.
  assertEquals(redactFile('Call (555) 123-4567 24 h if bleeding'), 'Call [removed: check the paper] 24 h if bleeding')
})

Deno.test('rescreen review pass 2 · a quote ending in a sentence, an hours schedule and a gram conversion keep their words; a card and a long multiples run are cut (CUL-3087)', () => {
  for (const q of [
    'Call if she stops eating. vet', 'Call if she stops eating. co', 'Si deja de comer, llame. vet',
    'Call at 12, 24, 36, 48, 72 hours to report appetite', 'Llame 12, 24, 36, 48, 72 horas después',
    '5-6 lb (2268 2722 g); call if she loses more', '4-5 lb (1814 2268 g)',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  for (const q of ['weight 4111 1111 1111 1111', 'Call 125 250 375 500 hours', 'Call 111 222 333 444 hours', '1234 5678 units']) {
    assert(screensFile(q), q)
    assert(!/\d/.test(redactFile(q).replace(/ hours| units/, '')), `${q} => ${redactFile(q)}`)
  }
})

Deno.test('the paperwork screen keeps readings, schedules, spaced thousands and tapers; "or more" beats a money word, never a sign (CUL-3092, CUL-3093)', () => {
  for (const q of [
    // CUL-3092: a reading trend after a comparison, schedules, readings before a mass or energy unit, a
    // spaced thousands range and a decimal taper.
    'Call if sodium above 160 155 150 trend.', 'Feed at 06 10 14 18 22 h', 'Recheck 6 12 18 24 36 48 72 hours',
    'Check glucose 12 24 36 48 72 96 hours', 'Weights 3450 3315 g', 'Intake 1250 1125 kcal',
    'Call if weight under 2 500-2 600 (5.51-5.73).', 'Prednisolone 20 15 10 7.5 5 mg',
    // CUL-3093, ruling a: a comparison after the number beats a money word touching it.
    'Food amount: 0.50 or less of normal, call.', 'Call if amount 0.50 or less of usual.',
    'Call if total: 2.50 or more per day.', 'Call if dose total 0.50 or more ml.',
    // Adversarial pass 1: a decimal comma or dashes in a taper, an uneven trend, a steep loss, "and under".
    'Prednisolone 20 15 10 7,5 5 mg', 'Prednisolone 20 – 15 – 10 – 7.5 – 5 mg', 'Call if sodium above 160 157 150',
    'Call if sodium < 135 132 130', 'Weights 4500 3315 g', 'Call if amount 0.50 and under',
    // Adversarial pass 2: a decimal fever trend, "wt", "at:".
    'Call if > 103.5 104 104.5', 'Call vet if temp over 103.5 104 104.5', 'Wt 3450 3315 g', 'Feed at: 06 10 14 18 22 h',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  const R = '[removed: check the paper]'
  for (const [q, out] of [
    // A trunk prefix: the French phone in days, in hours past 23, stepping by two hours, or with no "at".
    ['06 12 24 48 96 days', `${R} days`], ['Recheck 06 12 24 48 96 days', `Recheck ${R} days`],
    ['06 12 24 48 96 hours', `${R} hours`], ['02 04 06 08 10 h', `${R} h`], ['Clinique 05 08 11 14 17 h', `Clinique ${R} h`],
    // Privacy pass 1: a label before a clock, a reading pair or a comparison list makes it the label's number.
    ['Call 04 08 12 16 20 h', `Call ${R} h`], ['Tél: 07 11 15 19 23 h', `Tél: ${R} h`], ['Card 4111 4222 4333 g', `Card ${R} g`],
    ['IBAN 4321 4100 4000 ml', `IBAN ${R} ml`], ['Card 1111 1112 1113 g', `Card ${R} g`], ['Call over 160 155 150', `Call over ${R}`],
    ['Card over 4111 4222 g', `Card over ${R} g`],
    // Privacy pass 2: a label before a grouped range, a sign before the comparison, a whole mobile after a
    // comparison or a contact's label, and three fours after a measure word.
    ['Call over 212 555-312 456', `Call over 212 ${R}`], ['Policy up to 100 200-300 400', `Policy up to 100 ${R}`],
    ['Estimate: $ under 2 500-2 600', `Estimate: $ under ${R}`], ['Fee $ above 120 240 360', `Fee $ above ${R}`],
    ['Reach 612 645 678', `Reach ${R}`], ['Contact Dr Lee at least 612 645 678', `Contact Dr Lee at least ${R}`],
    ['Fax number is over 555 666 777', `Fax number is over ${R}`], ['above 555 666 777', `above ${R}`],
    ['Food 4111 4222 4333 g', `Food ${R} g`], ['Water 6123 6456 6789 ml', `Water ${R} ml`],
    // Multiples past a week of hours, a card before a mass unit, two fours far apart, a falling spaced range.
    ['111 222 333 444 hours', `${R} hours`], ['weight 4111 1111 1111 1111 g', `weight ${R} g`], ['1234 5678 g', `${R} g`],
    ['Call if weight under 2 600-2 500 (5.51)', `Call if weight under ${R}`],
    // A list after a comparison is never a phone's length, and one that ends in a phone's digits loses the phone.
    ['above 47 48 49 50 51', `above 47 ${R}`], ['temp over 160 155 150 1234567', `temp over 160 155 150 ${R}`],
    // A currency sign or code touching the number keeps it a price under ruling a.
    ['Deposit $150 or more', `Deposit ${R} or more`], ['45,00 € or more', `${R} or more`],
    ['Price up to 45,00 € or more', `Price up to ${R} € or more`], ['usd 45.00 or more', `${R} or more`],
    ['45.00 USD or more', `${R} or more`], ['Total $2.50 or more', `${R} or more`], ['EUR 45 or more', `${R} or more`],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // Residuals for the PM, pinned as shown: a price with a money word and no sign (ruling a's accepted
  // leak), and a French phone that reads as a feeding clock right after "at".
  for (const q of ['Cost 45.00 or more', 'Pay 45.00 or more at desk', 'Feed at 06 09 12 15 18 h']) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})

Deno.test('the rescreen cuts the web, price and phone shapes CUL-3094 lists; CHF in a call line keeps its number', () => {
  const R = '[removed: check the paper]'
  for (const [q, out] of [
    // Web: ".se", ".eu", ".pt" or ".ie" with a path in any case, or after a mixed-case label.
    ['Book at happypaws.SE/book if worse.', `Book at ${R} if worse.`], ['Book at happypaws.pt/book', `Book at ${R}`],
    ['see Happypaws.EU/book', `see ${R}`], ['see happypaws.PT/en/book', `see ${R}`], ['Book happyPaws.EU', `Book ${R}`],
    // Prices: a weak code after a money word, the new signs and codes, "45,-".
    ['Fee CHF 120', `Fee ${R}`], ['Fee: CHF 45 due at pickup', `Fee: ${R} due at pickup`],
    ['Call if CHF. Fee: CHF 85 due', `Call if CHF. Fee: ${R} due`], ['Fee: R 450', `Fee: ${R}`],
    ['Fee CHF 85 per visit', `Fee ${R} per visit`], ['Fee CHF 85 + VAT', `Fee ${R} + VAT`], ['Fee CHF 1,200', `Fee ${R}`],
    ["Fee CHF 1'200", `Fee ${R}`], ['Fee: Rp 45.000', `Fee: ${R}`], ['Total 45 zł', R],
    ['Consult fee: Rs 450', `Consult fee: ${R}`], ['Fee ₪ 120', `Fee ${R}`], ['45 zł', R], ['Fee 45,- per visit', `Fee ${R} per visit`],
    // A sign beats a comparison (ruling a on CUL-3093).
    ['₩ 45000 or more', `${R} or more`], ['Price 45,- or more', `Price ${R} or more`],
    // A card's or an account's label takes its number; a unit held after it stays.
    ['Card ending 4111 or more', `${R} or more`], ['Card ending in 4111', R],
    ['Account no: 12345678', R],
    // Phones: a square-bracket area code, "Ph", an extension, a "+" with spaces after its commas.
    ['Call [555] 123-4567 if worse', `Call ${R} if worse`], ['Call [555]123-4567', `Call ${R}`], ['+1 [555] 123-4567', R],
    ['Ph: 47 48 49 50 51 hours', `Ph: ${R} hours`], ['Ph. 555 123 4567', `Ph. ${R}`], ['PH 555 123 4567', `PH ${R}`],
    ['47 (412.34) ext 5678', `47 (412.34) ${R}`], ['Call 47 (412.34) ext. 5678', `Call ${R}`], ['Call 555-123-4567 ext 12', `Call ${R}`],
    ['+47, 48, 49, 50, 51', R], ['Call +47, 48, 49, 50, 51', `Call ${R}`], ['[555] 123-4567', R],
    // Review pass 1: an account number keeps the dose after it.
    ['Account #55231 - 10 mg meloxicam', `${R} - 10 mg meloxicam`], ['Card ending 4111 3 vomits', `${R} 3 vomits`],
    ['Seizures [3] 555-123-4567', `Seizures [3] ${R}`], ['Glucose [250] 555-123-4567', `Glucose [250] ${R}`],
    ['Visa 2000 mg', `${R} 2000 mg`],
    // Adversarial pass 2: only the label goes before a unit or a year; a bracket with no phone label stays.
    ['Account: 12000 IU vitamin', `${R}: 12000 IU vitamin`], ['Visa 2026 recheck', `${R} 2026 recheck`],
    ['At [120] 555-1234 breaths', `At [120] ${R} breaths`], ['Acct 98765 kg', `${R} 98765 kg`],
  ]) {
    assert(screensFile(q), q)
    assertEquals(redactFile(q), out, q)
  }
  // Kept: CHF with no money word before it, a rate or a comparison after it; a lab slash; pH; "R" in vitals;
  // "account" as a word; a short extension-like note.
  for (const q of [
    'Call if CHF 40+ breaths/min', 'CHF 45 breaths per minute, call us', 'Call if CHF signs worsen over 40 breaths',
    'Fee review: CHF 45 breaths/min', 'Pay attention: CHF 45', 'Total charges CHF 45 or more', 'Consult CHF 45',
    'Check clotting.PT/PTT tomorrow', 'Call if bleeding.pt/inr rises', 'mmHg.PT normal',
    'Call if urine pH 6.5 7.0 7.5 8.0', 'PH: 6.5 7.0 7.5 8.0 call', 'Call vet. Ph 6.5', 'Call if PCV 15.00 Rs',
    'Total protein R 32', 'Total: T 101.5 P 120 R 32', 'NaCl 0.9% ext 2 cm',
    // Review pass 1 (privacy and adversarial): a breathing threshold after "total", a fee word or a comma;
    // "R", "Rp" and "Fr." in clinical lines; ",-" with no money word; a "+" scale; a joint's extension;
    // pH to three places or in whole numbers; a lab path or a lab name before a country ending; Polish.
    'Count total breaths, CHF 40 at rest = call', 'Total CHF 40 call', 'Fee waived, CHF 40 resting rate',
    'Charge nurse notes CHF 40 resting resp', 'Balance issues, CHF 45 at rest',
    'Cost of meds discussed, CHF 40 rpm sleeping: call us', 'Fees reviewed with owner, CHF 40 at rest = call',
    'Price explained, CHF 40 sleeping RR: call', 'Total: CHF 40 respiraciones por minuto', 'Total CHF 40 rpm',
    'Balance CHF 40 SRR', 'Total: R 32', 'Total R 60 call us', 'Total: Fr. 12 catheter', 'Total Rp 3',
    'RR at home 32,-,40,- call if over 40', 'Glucose curve: 320,-,180,-,90', 'Glucose 45,- call if lower',
    'Dosis 1,- comprimido cada 12 h', 'Proteinuria 2,-', 'Give 2,- tabs',
    'Urine protein +30, 100, 300, 500', 'Weight +50, 75, 100, 125 g', 'Glucose curve +120, 180, 250, 310',
    'Leg extension 120 degrees, call if less', 'Stifle extension 140 degrees', 'Rehab: passive ext 100 reps', 'Ext 120 mmHg',
    'Venous gas: PH 7.352 7.412', 'PH 7.215, 7.198, 7.301', 'PH 7.2 / 7.25 / 7.31 (3 draws)', 'PH 6, 7, 8, 7, 6, 7, 8',
    'coag.PT/fibrinogen 400', 'clotting.PT/PT-INR 2.5', 'Elevated NT-proBNP.PT normal', 'Pies 2 złamania',
    // Privacy pass 2: two-digit readings after a "+" with no phone label.
    'RR +32, 36, 40, 44 call if over 44', 'Glucose change +12, 14, 16, 18',
    // Adversarial pass 2: a breathing threshold after a fee word with anything but a fee after it, ",-" after
    // "exam" or "consult", a "+" run with a unit, blood-gas pH shorthand, a Spanish symptom or "pt" before a
    // slash, a bracketed number before a phone with no phone label, a bracketed dose range.
    'Fee discussed: CHF 40 breathing rate, come in', 'Fee waived: CHF 40 breathing at home means emergency',
    'Cost of meds discussed: CHF 40 at night, phone us', 'Cost of Vetmedin discussed: CHF 40 = ER visit',
    'Price of meds reviewed: CHF 40 per minuto', 'Cost reviewed: CHF 40 durmiendo, acudir a urgencias',
    'Owner paid attention to RR: CHF 40 at night', 'Payment: CHF 2 stage', 'Exam: 38,- temp', 'Consult: 3,- days of vomiting',
    'Kitten gained +12, 15, 18, 22 g daily', 'HR +15, 20, 25, 35 bpm after exercise', 'PH 7.21/45/18',
    'Blood gas PH 7.21/45/18/-5', 'PH 7.2, 7.3, 7.1 (15 min apart)', 'Urine PH 6.5 6.0 7.0 (24 h)',
    'No come.se/vomita', 'anorexia.se/llamar', 'vomiting.se/come poco', 'sangrado.pt/encías pálidas',
    'Spoke with owner.pt/vomiting x3', 'No come.se/veterinario', '[300] 250-1000 mg/kg',
  ]) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
  // Residuals for the PM, pinned as shown: an all-capitals label before ".EU" or ".PT" with no path
  // ("BLEEDING.PT" is a lab line), a money word with a comparison after (ruling a), and an unlabelled
  // rising comma list (readings, CUL-3092).
  // "Fr." is a catheter's French size ("Total: Fr. 12 catheter"), so a franc after it is a residual too, as is
  // ",-" after "consult", which opens clinical lines ("Consult: 3,- days of vomiting"). "Acct 98765 kg" (above)
  // keeps its number: a unit after it reads as a dose.
  for (const q of ['HAPPYPAWS.EU', 'VETCARE.PT', 'fee 45 or more', 'Fee CHF 45 or more', '555, 1234, 5678', 'Fee Fr. 45', 'Consult 45,- per visit']) {
    assert(!screensFile(q), q)
    assertEquals(redactFile(q), q, q)
  }
})
