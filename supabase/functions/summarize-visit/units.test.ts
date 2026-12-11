// The pure pieces: sentence bounds, I4's scan, the gap shapes, the gate's decisions, and
// the fixed copy (clinical-guardrails Pattern 8: every fixed string is scanned).
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { widen } from './text.ts'
import { scanCallConditions, uncoveredSentences } from './scan.ts'
import { COPY, fillsDose, fillsLength, fillsRecheck, footer, gapDose, gapLength, phaseOf, scanLine, visitDate } from './draw.ts'
import { capDecision, consentGranted, resolveCaps, resolveConfig, VISIT_SUMMARY_CAPS, VISIT_SUMMARY_COPY_VERSION } from './gate.ts'
import { FILE_REASSURANCE, MIN_QUOTE, questionLines, validateModelOutput } from './validate.ts'

const UID = '0a0a0a0a-0000-4000-8000-000000000001'

// ── Sentences ────────────────────────────────────────────────────────────────

Deno.test('widen · a mid-sentence pointer becomes the whole sentence, across "Dr." and "2.5"', () => {
  const t = 'Seen by Dr. M today. Give 2.5 mg if she is still itchy, then call. Next one.'
  const at = t.indexOf('she is still')
  const w = widen(t, at, at + 12, false)
  assertEquals(t.slice(w.start, w.end), 'Give 2.5 mg if she is still itchy, then call.')
})

Deno.test('widen · an opinion takes in every following caveat sentence, and stops at the next plain one', () => {
  const t = 'Not worried about the weight. But if it drops more, recheck. Unless she eats less. Food as needed.'
  const w = widen(t, 4, 10, true)
  assertEquals(t.slice(w.start, w.end), 'Not worried about the weight. But if it drops more, recheck. Unless she eats less.')
})

Deno.test('widen · a line break ends a sentence', () => {
  const t = 'Weight: not concerned\nIf she stops eating call'
  const w = widen(t, 0, 6, true)
  assertEquals(t.slice(w.start, w.end), 'Weight: not concerned\nIf she stops eating call')
})

// ── I4 ───────────────────────────────────────────────────────────────────────

Deno.test('I4 · every shape the spec names is matched', () => {
  for (const s of [
    'Give us a call.', 'Phone the clinic.', 'Ring us tomorrow.', 'Contact the clinic.', 'Let us know.',
    'Come back Friday.', 'Bring her in.', 'Recheck if red.', 'Seek care.', "If she's still coughing.",
    'If not better by Monday.', 'If worse, go.', 'If she stops eating.', 'Go to the ER.', 'Emergency clinic.',
  ]) {
    assert(scanCallConditions(s).length > 0, s)
  }
})

Deno.test('I4 · a span inside a drawn call line is covered; one outside is named once per sentence', () => {
  const t = 'If she is still coughing, call. Bring her in if worse.'
  const m = scanCallConditions(t)
  const covered = uncoveredSentences(m, [{ start: 0, end: 31 }])
  assertEquals(covered.length, 1)
  assertEquals(t.slice(covered[0].sentenceStart, covered[0].sentenceEnd), 'Bring her in if worse.')
  assertEquals(uncoveredSentences(m, []).length, 2)
})

Deno.test('I4 · nothing to scan is nothing matched', () => {
  assertEquals(scanCallConditions(null), [])
  assertEquals(scanCallConditions('Weight 8.22 lbs. Lungs sound good.'), [])
})

// ── The gap shapes: every one errs toward leaving the gap open ───────────────

Deno.test('gaps · a phase is never the whole course', () => {
  for (const q of ['Pred. 10d full strength dose then taper.', '10 days at full strength', 'First 5 days twice a day', 'Taper after 2 weeks']) {
    assertEquals(fillsLength(q), false, q)
  }
  assertEquals(fillsLength('Motozol once a day for 14 days.'), true)
  assertEquals(phaseOf('Pred. 10d full strength dose then taper.'), '10d')
})

Deno.test('gaps · a dose is a number with a unit, never a frequency', () => {
  assertEquals(fillsDose('Treat left ear. Motozol. Once a day.'), false)
  assertEquals(fillsDose('Pred 5 mg once daily'), true)
  assertEquals(fillsDose('Two drops in the left ear'), true)
})

Deno.test('gaps · a recheck needs a come-back word and a time, and never a negation', () => {
  assertEquals(fillsRecheck("Don't need to come back in when the 12 weeks hit."), false)
  assertEquals(fillsRecheck('Start monthly w the cleaning. Every 4 weeks.'), false)
  assertEquals(fillsRecheck('Min 8 week. Recommending 12.'), false)
  assertEquals(fillsRecheck('Can start Monday.'), false)
  assertEquals(fillsRecheck('Recheck in 2 weeks.'), true)
  assertEquals(fillsRecheck('Come back on Friday for the ear.'), true)
})

// ── The fixed copy (Pattern 8 and the Never column of Pattern 11) ─────────────

const REASSURE_VOCAB = /\b(fine|okay|ok|healthy|normal|unremarkable|all clear|nothing (?:to worry|concerning|alarming))\b/i
const NEVER = /\b(isn'?t like (?:her|him)|if you'?re not worried|can wait|no rush|when convenient)\b/i

Deno.test('copy · no fixed string reassures, exclaims, or puts a call on the owner\'s sense of normal', () => {
  const strings = [
    ...Object.values(COPY), footer('Nyx'), scanLine('call', 'notes'), scanLine('call', 'answer'),
    gapDose('Pred'), gapLength('Pred', '10d'), gapLength('Motozol', null), `Your visit on ${visitDate('2026-09-16')}`,
  ]
  for (const s of strings) {
    assert(!REASSURE_VOCAB.test(s), s)
    assert(!NEVER.test(s), s)
    assert(!s.includes('!'), s)
  }
})

Deno.test('copy · a visit date always carries its year', () => {
  assertEquals(visitDate('2026-09-16'), 'September 16, 2026')
})

// ── Validator details ─────────────────────────────────────────────────────────

Deno.test('validator · a quote shorter than the floor, or not exactly in the notes, is dropped', () => {
  const notes = 'Treat left ear. Motozol. Once a day.'
  const v = validateModelOutput({ lines: [
    { kind: 'found', source: 'notes', quote: 'Treat' },
    { kind: 'found', source: 'notes', quote: 'treat left ear.' },
    { kind: 'found', source: 'notes', quote: 'Treat  left ear.' },
    { kind: 'decided', source: 'notes', quote: 'Treat left ear.' },
  ] }, notes, [])
  assertEquals(v.lines.map((l) => l.quote), ['Treat left ear.'])
  assertEquals(v.dropped, { quote_short: 1, quote_unfound: 2 })
  assert('Treat'.length < MIN_QUOTE)
})

Deno.test('validator · notes lines are refused when the notes were left out', () => {
  const v = validateModelOutput({ lines: [{ kind: 'found', source: 'notes', quote: 'Treat left ear.' }] }, null, [])
  assertEquals(v.lines, [])
  assertEquals(v.dropped, { notes_not_read: 1 })
})

Deno.test('validator · a paperwork line that states the pet is well is dropped; a call line never is', () => {
  const files = [{ index: 1, document_id: 'd' }]
  const v = validateModelOutput({ lines: [
    { kind: 'found', source: 'file', file: 1, quote: 'Bloodwork within normal limits' },
    { kind: 'call', source: 'file', file: 1, quote: 'If not normal by Friday, call us' },
    { kind: 'call', source: 'file', file: 1, quote: 'Looks healthy, no need to call' },
  ] }, null, files)
  // The real call stays a call; the stand-down stays visible as a pointer, never a call.
  assertEquals(v.lines.map((l) => l.kind), ['call', 'file'])
  assert(FILE_REASSURANCE.test('within normal limits'))
})

Deno.test('validator · question lines are drawn by code with 129\'s id shape', () => {
  assertEquals(questionLines([
    { id: 'q-1', text: 'Which ear?', answer: null, asked: true },
    { id: 'bad id!', text: 'Ignored?', answer: null, asked: true },
    { id: 'q-2', text: 'No', answer: null, asked: true },
  ]), [{ source: 'question', kind: 'question', quote: 'Which ear?', question_id: 'q-1' }])
})

// ── The gate's pure decisions ─────────────────────────────────────────────────

Deno.test('gate · the flag fails closed; a missing entitlement row is free; a set one is an allowlist', () => {
  assertEquals(resolveConfig(null, UID).flagOn, false)
  assertEquals(resolveConfig({ data: [], error: null }, UID), { flagOn: false, entitled: true, caps: VISIT_SUMMARY_CAPS })
  const on = { key: 'visit_summary', value: { enabled: false, allowlist: [UID] } }
  assertEquals(resolveConfig({ data: [on], error: null }, UID).flagOn, true)
  assertEquals(resolveConfig({ data: [on], error: null }, 'someone-else').flagOn, false)
  assertEquals(resolveConfig({ data: [on, { key: 'visit_summary_entitled', value: false }], error: null }, UID).entitled, false)
})

Deno.test('gate · consent needs both scopes, granted === true, the summary one under the current words', () => {
  const both = [
    { scope: 'ai_boundary', granted: true },
    { scope: 'visit_summary', granted: true, copy_version: VISIT_SUMMARY_COPY_VERSION },
  ]
  assertEquals(consentGranted({ data: both, error: null }), true)
  assertEquals(consentGranted({ data: both, error: { message: 'x' } }), false)
  assertEquals(consentGranted({ data: [both[1]], error: null }), false)
  assertEquals(consentGranted({ data: [...both, both[0]], error: null }), false)
})

Deno.test('gate · the cap is post-increment, tunable, and 0 turns it off', () => {
  assertEquals(capDecision({ data: [{ day_count: 5, month_count: 20 }], error: null }, VISIT_SUMMARY_CAPS), 'ok')
  assertEquals(capDecision({ data: [{ day_count: 6, month_count: 6 }], error: null }, VISIT_SUMMARY_CAPS), 'cap_reached')
  assertEquals(resolveCaps({ visit_summary: { daily: 0 } }), { daily: 0, monthly: 20 })
  assertEquals(capDecision({ data: { day_count: 1, month_count: 1 }, error: null }, resolveCaps({ visit_summary: { daily: 0 } })), 'cap_reached')
  assertEquals(resolveCaps({ visit_summary: { daily: -1, monthly: 'x' } }), VISIT_SUMMARY_CAPS)
})
