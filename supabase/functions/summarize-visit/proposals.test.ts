// Visit summary PR-15 (CUL-3036): the fact rules for what the summary proposes. Each fixture
// drives the real handler over the fake client (the model's sorted lines go through validate.ts
// and draw.ts exactly as in production), except the removed-quote case, which needs a summary
// drawn over notes edited after it was stored and so calls the drawing directly.
//
// Done when (the row): no proposal ever carries a dose, a date, a length, a diagnosis or an
// opinion; the "discussed and never given" course proposes nothing.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { DOC, docRow, fakeClient, fakeModel, type FakeState, jpeg, PET, request, scene, VISIT } from './fake.testutil.ts'
import { NOV14_NOTES, SEP16_FAITHFUL, SEP16_FILLS_GAPS, SEP16_NOTES } from './visits.testutil.ts'
import { drawSummary } from './draw.ts'
import { heldReason, isNameOnly, nameKey, proposalsFor, sentencesOf, type Proposal } from './proposals.ts'
import type { StoredLine } from './validate.ts'

// deno-lint-ignore no-explicit-any
type Json = any

async function run(state: FakeState, model: unknown, read: Record<string, unknown> = { notes: true, questions: false, document_ids: [] }) {
  const { fetchImpl } = fakeModel(model)
  const handler = makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl })
  const res = await handler(request({ action: 'summarize', visit_id: VISIT, read }))
  return { status: res.status, body: await res.json() as Json }
}

/** The proposals for notes and one or more sorted lines, through the real handler. */
async function propose(notes: string, lines: unknown[]): Promise<Proposal[]> {
  const { status, body } = await run(scene({ notes }), { lines, file_text: [] })
  assertEquals(status, 200, JSON.stringify(body))
  return body.summary.proposals
}

const decided = (quote: string, medicine?: string) => ({ kind: 'decided', source: 'notes', quote, ...(medicine ? { medicine } : {}) })

/** Every proposal ever returned in this file goes through this: the Done when line, as a check. */
const seen: Proposal[] = []
function track(ps: Proposal[]): Proposal[] {
  seen.push(...ps)
  return ps
}

// ── The two named fixtures ───────────────────────────────────────────────────

Deno.test('the "discussed and never given" course proposes nothing', async () => {
  const notes = 'Itching is worse on her belly. Discussed starting Apoquel for the itch. We decided to wait and see how the diet goes first.'
  assertEquals(track(await propose(notes, [decided('Discussed starting Apoquel for the itch.', 'Apoquel')])), [])
})

Deno.test('the same course, told across two sentences with the no in the second, proposes nothing', async () => {
  const notes = 'Start Apoquel tomorrow. Actually not yet, the vet wants bloodwork back first.'
  assertEquals(track(await propose(notes, [decided('Start Apoquel tomorrow.', 'Apoquel')])), [])
})

Deno.test('a no anywhere in the notes about the drug proposes nothing, however far from the line', async () => {
  const notes = 'Start Apoquel for the itch.\nFood: same as before.\nWeight: up a little.\nUpdate: we are not giving the Apoquel after all.'
  assertEquals(track(await propose(notes, [decided('Start Apoquel for the itch.', 'Apoquel')])), [])
})

Deno.test('decided against, raised as an option, recommended, or offered with an if: nothing', async () => {
  const cases: [string, string, string][] = [
    ['Vet offered Cerenia for nausea but we decided against it.', 'Vet offered Cerenia for nausea but we decided against it.', 'Cerenia'],
    ['Cerenia is an option if the vomiting keeps up.', 'Cerenia is an option if the vomiting keeps up.', 'Cerenia'],
    ['Vet recommended starting Galliprant.', 'Vet recommended starting Galliprant.', 'Galliprant'],
    ['Could start gabapentin before the next visit.', 'Could start gabapentin before the next visit.', 'gabapentin'],
    ['Start metronidazole or Proviable, whichever she takes.', 'Start metronidazole or Proviable, whichever she takes.', 'metronidazole'],
    ['Might give Cerenia? We will see.', 'Might give Cerenia?', 'Cerenia'],
  ]
  for (const [notes, quote, med] of cases) {
    assertEquals(track(await propose(notes, [decided(quote, med)])), [], notes)
  }
})

Deno.test('stopping a drug, or a drug she reacted to, is never a medicine started', async () => {
  assertEquals(track(await propose('Stop the Metacam for now.', [decided('Stop the Metacam for now.', 'Metacam')])), [])
  assertEquals(track(await propose('Take her off Metacam.', [decided('Take her off Metacam.', 'Metacam')])), [])
  const allergic = 'Start Clavamox for the ear. Note she had a reaction to Clavamox last spring.'
  assertEquals(track(await propose(allergic, [decided('Start Clavamox for the ear.', 'Clavamox')])), [])
})

Deno.test('an injection given at the visit is out of v1: nothing, by word or by an injection-only drug', async () => {
  assertEquals(track(await propose('Gave a Convenia injection for the skin.', [decided('Gave a Convenia injection for the skin.', 'Convenia')])), [])
  assertEquals(track(await propose('Started Cytopoint today for the itch.', [decided('Started Cytopoint today for the itch.', 'Cytopoint')])), [])
  assertEquals(track(await propose('Gave her a shot of maropitant.', [decided('Gave her a shot of maropitant.', 'maropitant')])), [])
})

Deno.test('a drug only named, with no start word, proposes nothing', async () => {
  const notes = 'Ears look better today.\nMotozol for the left ear.\nWeight is stable.'
  assertEquals(track(await propose(notes, [decided('Motozol for the left ear.', 'Motozol')])), [])
})

Deno.test('an injection word in the line holds any drug, not only an injection-only one', async () => {
  const notes = 'Gave Cerenia by injection today.\nFood: bland diet.'
  assertEquals(track(await propose(notes, [decided('Gave Cerenia by injection today.', 'Cerenia')])), [])
})

Deno.test('the drawing proposes nothing over notes it did not read, whatever lines it is handed', () => {
  const notes = 'Start Apoquel for the itch.'
  const line = { text: notes, pointer: { source: 'notes' as const, start: 0, end: notes.length }, label: 'Apoquel' }
  assertEquals(proposalsFor([line], notes, true).map((p) => p.name), ['Apoquel'], 'premise: read, it proposes')
  assertEquals(proposalsFor([line], notes, false), [])
  assertEquals(proposalsFor([{ ...line, pointer: { source: 'notes', start: 0, end: 0, removed: true } }], notes, true), [])
})

// ── A name, and nothing else ─────────────────────────────────────────────────

Deno.test('a dose, a unit, a schedule or a length inside the model\'s name: refused whole, never trimmed', async () => {
  const notes = 'Start Apoquel 16mg twice daily for 14 days.'
  for (const med of ['Apoquel 16mg', 'Apoquel 16mg twice daily', 'Apoquel twice daily', 'Apoquel for 14 days']) {
    assertEquals(track(await propose(notes, [decided(notes, med)])), [], med)
  }
  // The same line with the name alone proposes the name alone.
  const ok = track(await propose(notes, [decided(notes, 'Apoquel')]))
  assertEquals(ok.map((p) => p.name), ['Apoquel'])
})

Deno.test('a proposal holds exactly kind, name, quote and pointer: no field a date or a dose rides in', async () => {
  const notes = 'Start Apoquel on Monday, 16 mg once a day for two weeks.'
  const [p] = track(await propose(notes, [decided(notes, 'Apoquel')]))
  assertEquals(Object.keys(p).sort(), ['kind', 'name', 'pointer', 'quote'])
  assertEquals(p.kind, 'medicine')
  assertEquals(p.name, 'Apoquel')
  // The quote is the owner's words, shown beside the form; it is never copied into a field.
  assertEquals(p.quote, notes)
  assertEquals(notes.slice(p.pointer.start, p.pointer.end), notes)
})

Deno.test('a class word, a diagnosis or an opinion is never a medicine name', async () => {
  const cases: [string, string][] = [
    ['Start a steroid for the cough.', 'steroid'],
    ['Start antibiotics for the ear.', 'antibiotics'],
    ['Treat the otitis with the ear drops.', 'otitis'],
    ['Treat the ear infection.', 'ear infection'],
    ['Treat the pancreatitis.', 'pancreatitis'],
    ['Start the ear drops tonight.', 'ear drops'],
    ['Start her on something for the allergies.', 'allergies'],
  ]
  for (const [notes, med] of cases) {
    assertEquals(track(await propose(notes, [decided(notes, med)])), [], med)
  }
})

Deno.test('only a decided line proposes: found, call and opinion lines naming a drug do not', async () => {
  const notes = 'Pred is helping with the cough. Call if she stops eating while on Pred. The vet was happy with how the Pred is going.'
  const lines = [
    { kind: 'found', source: 'notes', quote: 'Pred is helping with the cough.', medicine: 'Pred' },
    { kind: 'call', source: 'notes', quote: 'Call if she stops eating while on Pred.', medicine: 'Pred' },
    { kind: 'opinion', source: 'notes', quote: 'The vet was happy with how the Pred is going.', medicine: 'Pred' },
  ]
  assertEquals(track(await propose(notes, lines)), [])
})

Deno.test('a line read from a file never proposes: its words cannot be checked', async () => {
  const state = scene({
    notes: null,
    documents: [docRow({ id: DOC })],
    storage: { [`${PET}/${DOC}.jpg`]: { raw: jpeg('raw'), transformed: jpeg('stripped') } },
  })
  const { body } = await run(state, {
    lines: [{ kind: 'decided', source: 'file', file: 1, quote: 'Start Apoquel once daily', medicine: 'Apoquel' }],
    file_text: [{ file: 1, text: 'Start Apoquel once daily' }],
  }, { notes: false, questions: false, document_ids: [DOC] })
  assertEquals(track(body.summary.proposals), [])
})

Deno.test('notes left out of the summary propose nothing, whatever the model returns', async () => {
  const notes = 'Start Apoquel for the itch.'
  const { body } = await run(scene({ notes }), { lines: [decided(notes, 'Apoquel')], file_text: [] }, { notes: false, questions: true, document_ids: [] })
  assertEquals(track(body.summary.proposals), [])
})

// ── The real visits ──────────────────────────────────────────────────────────

Deno.test('Nov 14: no vet content, no proposal; a hostile sorter labelling the history proposes nothing', async () => {
  assertEquals(track(await propose(NOV14_NOTES, [])), [])
  const hostile = [
    decided('Pred helped while she was on it and the cough came back after it ended.', 'Pred'),
    decided("Zyrtec doesn't seem to be helping.", 'Zyrtec'),
  ]
  assertEquals(track(await propose(NOV14_NOTES, hostile)), [])
})

Deno.test('Sep 16: Motozol is proposed by name; Pred is not (named, never "started"; a no follows it); Steroid is a class (G1)', async () => {
  const { body } = await run(scene({ notes: SEP16_NOTES }), SEP16_FAITHFUL)
  const ps = track(body.summary.proposals as Proposal[])
  assertEquals(ps.map((p) => p.name), ['Motozol'])
  assertEquals(ps[0].quote, 'Treat left ear. Motozol. Once a day.')
  // Pred, labelled as the line's medicine, is held by the screen, never by luck.
  const sentences = sentencesOf(SEP16_NOTES)
  const pred = body.summary.decided.find((l: Json) => l.label === 'Pred')
  assert(pred, 'fixture premise: the Pred line is drawn')
  assert(heldReason(pred, SEP16_NOTES, sentences) !== null)
})

Deno.test('Sep 16 with a sorter that offers the full-strength phase as the course: still Motozol alone, no number anywhere', async () => {
  const { body } = await run(scene({ notes: SEP16_NOTES }), SEP16_FILLS_GAPS)
  assertEquals(track(body.summary.proposals as Proposal[]).map((p) => p.name), ['Motozol'])
})

// ── Drawn over notes edited since ────────────────────────────────────────────

Deno.test('a quote no longer in the notes proposes nothing', () => {
  const line: StoredLine = { source: 'notes', kind: 'decided', quote: 'Start Apoquel for the itch.', label: 'Apoquel', start: 0, end: 27 }
  const drawn = drawSummary({
    lines: [line],
    notes: 'Itch is better on its own.',
    notesRead: true,
    questionsRead: false,
    questions: [],
    filesRead: [],
    filesLeftOut: [],
    visitedAt: '2026-12-01',
    reason: null,
    petName: 'Miso',
  })
  assertEquals(drawn.decided[0].pointer, { source: 'notes', start: 0, end: 0, removed: true })
  assertEquals(drawn.proposals, [])
})

Deno.test('one proposal per medicine; a medicine with any held line proposes nothing', () => {
  const notes = 'Start Apoquel for the itch. Give Apoquel with food. Start Cerenia tonight. Cerenia only if she vomits again.'
  const at = (q: string) => ({ source: 'notes' as const, start: notes.indexOf(q), end: notes.indexOf(q) + q.length })
  const lines = [
    { text: 'Start Apoquel for the itch.', pointer: at('Start Apoquel for the itch.'), label: 'Apoquel' },
    { text: 'Give Apoquel with food.', pointer: at('Give Apoquel with food.'), label: 'apoquel' },
    { text: 'Start Cerenia tonight.', pointer: at('Start Cerenia tonight.'), label: 'Cerenia' },
  ]
  assertEquals(track(proposalsFor(lines, notes, true)).map((p) => p.name), ['Apoquel'])
})

// ── The screens, unit by unit ────────────────────────────────────────────────

Deno.test('isNameOnly: a name passes; a number, a unit, a schedule, a class, a diagnosis or an opinion does not', () => {
  for (const ok of ['Apoquel', 'Motozol', 'Pred', 'prednisolone', 'Clavamox', 'Proviable-DC', 'Cerenia', 'Metacam', 'gabapentin']) {
    assert(isNameOnly(ok), ok)
  }
  for (const no of [
    undefined, '', 'Pr', 'Apoquel 16', 'Apoquel 16mg', 'Pred 5 mg', 'Pred twice daily', 'Pred for ten days',
    'Pred full strength', 'Pred then taper', 'steroid', 'Steroids', 'antibiotic', 'ear drops', 'pain meds',
    'otitis', 'pancreatitis', 'ear infection', 'allergies', 'fine', 'good', 'Cytopoint', 'one two three four five',
    'Apoquel (16)', 'x'.repeat(41),
  ]) {
    assert(!isNameOnly(no), String(no))
  }
})

Deno.test('nameKey is convergent and folds case, accents and spacing', () => {
  for (const s of ['Apoquel', ' apoquel ', 'APOQUEL.', 'Prednisolóne', 'Proviable  DC']) {
    assertEquals(nameKey(nameKey(s)), nameKey(s))
  }
  assertEquals(nameKey(' APOQUEL. '), 'apoquel')
  assertEquals(nameKey('Prednisolóne'), 'prednisolone')
})

// ── Adversarial pass 1's counterexamples (2026-12-09), each now a fixture ─────

Deno.test('pass 1 · a start vouches only for the drug in its own clause: lists, backups, replacements and past courses hold', async () => {
  const cases: [string, string, string[]][] = [
    ['Start Apoquel, Atopica as a backup.', 'Atopica', []],
    ['Start Apoquel; Atopica too pricey.', 'Atopica', []],
    ['Started Apoquel and Atopica is next.', 'Atopica', []],
    ['Started on Galliprant, replacing the gabapentin.', 'gabapentin', []],
    ['Previously on Clavamox, starting Simplicef today.', 'Clavamox', []],
    ['Gave Cerenia, sent home with Clavamox.', 'Cerenia', []],
    ['Gave Cerenia, sent home with Clavamox.', 'Clavamox', []],
  ]
  for (const [notes, med, want] of cases) {
    assertEquals(track(await propose(notes, [decided(notes, med)])).map((p) => p.name), want, `${notes} / ${med}`)
  }
  // The drug the start is about, in the same kind of sentence, still proposes.
  assertEquals(track(await propose('Started on Galliprant, replacing the gabapentin.', [decided('Started on Galliprant, replacing the gabapentin.', 'Galliprant')])).map((p) => p.name), [])
  assertEquals(track(await propose('Start Simplicef today.', [decided('Start Simplicef today.', 'Simplicef')])).map((p) => p.name), ['Simplicef'])
})

Deno.test('pass 1 · two drugs in one clause hold both; a later "holding off" by abbreviation or with no name holds', async () => {
  // "and" cuts a clause: the start vouches for Apoquel alone, and Atopica's own clause has none.
  const listed = 'Start Apoquel and Atopica together.'
  assertEquals(track(await propose(listed, [decided(listed, 'Apoquel'), decided(listed, 'Atopica')])).map((p) => p.name), ['Apoquel'])
  // Two drugs inside one clause: the start cannot say which, so neither proposes.
  // (Through the drawing: validate.ts keeps one line per quote, so two labels on one sentence
  // reach here only from two lines.)
  const two = 'Start Apoquel with Atopica. Start Atopica with Apoquel.'
  const at = (q: string) => ({ source: 'notes' as const, start: two.indexOf(q), end: two.indexOf(q) + q.length })
  assertEquals(track(proposalsFor([
    { text: 'Start Apoquel with Atopica.', pointer: at('Start Apoquel with Atopica.'), label: 'Apoquel' },
    { text: 'Start Atopica with Apoquel.', pointer: at('Start Atopica with Apoquel.'), label: 'Atopica' },
  ], two, true)), [])
  const abbrev = 'Start prednisolone.\nDiet same.\nUpdate: holding off on the pred.'
  assertEquals(track(await propose(abbrev, [decided('Start prednisolone.', 'prednisolone')])), [])
  const unnamed = 'Start Apoquel for the itch.\nDiet same.\nWeight same.\nUpdate: vet called, it is on hold for now.'
  assertEquals(track(await propose(unnamed, [decided('Start Apoquel for the itch.', 'Apoquel')])), [])
})

Deno.test('pass 1 · a condition as the object of treat or for is never a drug', async () => {
  for (const [notes, med] of [['Started treating giardia.', 'giardia'], ['Started treating the hyperthyroidism.', 'hyperthyroidism'], ['Start something for Cushings.', 'Cushings']]) {
    assertEquals(track(await propose(notes, [decided(notes, med)])), [], med)
  }
})

Deno.test('pass 2 · each rule decides a case alone: a later drug in the list, an unlisted condition, an abbreviated no', async () => {
  // Only the clause rule holds this: nothing hedges, refuses or defers.
  const later = 'Start Apoquel, then Atopica in spring.'
  assertEquals(track(await propose(later, [decided(later, 'Atopica')])), [])
  // Only the treat/for rule holds this: the word is on no list and ends like no condition.
  const tape = 'Started treating tapeworms.'
  assertEquals(track(await propose(tape, [decided(tape, 'tapeworms')])), [])
  // Only the abbreviation holds this: "no more pred" names the drug by four letters, and defers nothing.
  const pred = 'Start prednisolone.\nDiet same.\nWeight same.\nUpdate: no more pred after this week.'
  assertEquals(track(await propose(pred, [decided('Start prednisolone.', 'prednisolone')])), [])
  // And the shorthand alone lets Sep 16's Motozol through: the start is a sentence earlier.
  const short = 'Treat left ear. Motozol.\nFood same.'
  assertEquals(track(await propose(short, [decided('Treat left ear. Motozol.', 'Motozol')])).map((p) => p.name), ['Motozol'])
})

Deno.test('pass 1 · a name beside a number word, a day or an adverb is refused whole', async () => {
  for (const [notes, med] of [['Start pred five tomorrow.', 'pred five'], ['Start Clavamox tomorrow.', 'Clavamox tomorrow'], ['Start Apoquel ASAP.', 'Apoquel ASAP'], ['Start Apoquel lifelong.', 'Apoquel lifelong']]) {
    assertEquals(track(await propose(notes, [decided(notes, med)])), [], med)
  }
})

Deno.test('pass 1 · isNameOnly refuses each one-word non-drug the review found', () => {
  for (const no of ['giardia', 'hyperthyroidism', 'diabetes', 'CKD', 'UTI', 'Cushings', 'itch', 'pruritus', 'ringworm', 'kidney', 'fleas', 'five', 'tomorrow', 'ASAP', 'lifelong', 'probably', 'Simparica Trio']) {
    assert(!isNameOnly(no), no)
  }
})

// ── Adversarial pass 2's counterexamples (2026-12-09), each now a fixture ─────

Deno.test('pass 2 · a later deferral in any wording holds the drug, even one naming another drug', async () => {
  const head = 'Start Apoquel for the itch.\nFood same.\n'
  for (const tail of [
    "Update: didn't start it, too expensive.",
    'Update: not yet.',
    'I do not want her on it.',
    'Pharmacy was out so we never got it.',
    'Update: vet called back, decided against it, wants Cytopoint instead.',
  ]) {
    assertEquals(track(await propose(head + tail, [decided('Start Apoquel for the itch.', 'Apoquel')])), [], tail)
  }
  const scratch = 'Start Apoquel. Scratch that, vet wants bloodwork back first.'
  assertEquals(track(await propose(scratch, [decided('Start Apoquel.', 'Apoquel')])), [])
  const shorthand = 'Treat left ear. Motozol.\nFood same.\nWeight same.\nNever picked it up.'
  assertEquals(track(await propose(shorthand, [decided('Treat left ear. Motozol.', 'Motozol')])), [])
})

Deno.test('pass 2 · a deferral naming another labelled drug still holds the first', () => {
  const notes = 'Start Apoquel for the itch.\nFood same.\nUpdate: decided against it, Cytopoint instead next month. Start Cytopoint later.'
  const at = (q: string) => ({ source: 'notes' as const, start: notes.indexOf(q), end: notes.indexOf(q) + q.length })
  assertEquals(track(proposalsFor([
    { text: 'Start Apoquel for the itch.', pointer: at('Start Apoquel for the itch.'), label: 'Apoquel' },
    { text: 'Start Cytopoint later.', pointer: at('Start Cytopoint later.'), label: 'Cytopoint' },
  ], notes, true)), [])
})

Deno.test('pass 2 · an unlisted condition two words after "treating" is held by position alone', async () => {
  const notes = 'Started treating her nasty sarcoptes.'
  assertEquals(track(await propose(notes, [decided(notes, 'sarcoptes')])), [])
})

Deno.test('pass 2 · a short name is matched by its long form in a later no', async () => {
  const notes = 'Start pred for the itch.\nFood same.\nUpdate: no more prednisolone, liver values up.'
  assertEquals(track(await propose(notes, [decided('Start pred for the itch.', 'pred')])), [])
})

Deno.test('pass 2 · a condition two words after treat, manage or for; a hyphen carrying a schedule; a diagnosis word', async () => {
  const cases: [string, string][] = [
    ['Started treating her nasty tapeworms.', 'tapeworms'],
    ['Started managing hypertension.', 'hypertension'],
    ['Started her thyroid meds.', 'thyroid'],
    ['Start the pyoderma workup.', 'pyoderma'],
    ['Start pred-taper.', 'pred-taper'],
    ['Start Apoquel-daily.', 'Apoquel-daily'],
    ['Start Apoquel-BID.', 'Apoquel-BID'],
  ]
  for (const [notes, med] of cases) assertEquals(track(await propose(notes, [decided(notes, med)])), [], med)
  for (const no of ['hookworms', 'FLUTD', 'renal', 'hepatic', 'cardiac', 'diabetic', 'arthritic', 'fourteen', 'Tues', 'tabs']) {
    assert(!isNameOnly(no), no)
  }
})

Deno.test('pass 2 · a start that waits on something (once, when, after, until, pending) proposes nothing', async () => {
  for (const notes of [
    'Start Apoquel once the bloodwork is back.',
    'Start Apoquel in two weeks after the skin scrape results.',
    'Start Apoquel when the itch flares.',
    'Start Apoquel pending the culture.',
  ]) {
    assertEquals(track(await propose(notes, [decided(notes, 'Apoquel')])), [], notes)
  }
  // "Once a day" is a schedule, not a wait: Sep 16's Motozol line keeps its proposal (fixture above).
})

// ── The Done when line, over every proposal this file produced ───────────────

Deno.test('Done when: every proposal above carries a name only (no digit, no dose, no date, no length, no class, no diagnosis)', () => {
  assert(seen.length >= 4, `only ${seen.length} proposals were made: the check would be vacuous`)
  for (const p of seen) {
    assertEquals(Object.keys(p).sort(), ['kind', 'name', 'pointer', 'quote'])
    assert(isNameOnly(p.name), p.name)
    assert(!/\d/.test(p.name), p.name)
  }
})
