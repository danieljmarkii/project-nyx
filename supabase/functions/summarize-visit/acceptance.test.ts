// Spec §10 acceptance 1 to 3, against the two visits of the ground truth brief, rebuilt
// from the words it quotes (visits.testutil.ts). Driven through the real handler.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { makeHandler } from './index.ts'
import { fakeClient, fakeModel, request, scene, VISIT } from './fake.testutil.ts'
import {
  NOV14_FAITHFUL,
  NOV14_NOTES,
  SEP16_CALL,
  SEP16_DROPS_CALL,
  SEP16_FAITHFUL,
  SEP16_FILLS_GAPS,
  SEP16_NOTES,
  SEP16_OPINION,
  SEP16_QUESTIONS,
} from './visits.testutil.ts'
import { COPY, isCallGap } from './draw.ts'

// deno-lint-ignore no-explicit-any
type Json = any

async function summarize(notes: string, model: unknown, questions: unknown[] = [], visitedAt = '2026-09-16') {
  const state = scene({ notes, questions, visitedAt })
  const { fetchImpl, sent } = fakeModel(model)
  const handler = makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl })
  const res = await handler(request({ action: 'summarize', visit_id: VISIT, read: { notes: true, questions: true, document_ids: [] } }))
  const body = await res.json() as Json
  return { state, body, sent }
}

Deno.test('acceptance 1 · Sep 16: the headline is the call instruction, verbatim', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  assertEquals(body.ok, true)
  assertEquals(body.summary.headline.text, SEP16_CALL)
  assertEquals(body.summary.calls[0].text, SEP16_CALL)
  const p = body.summary.headline.pointer
  assertEquals(SEP16_NOTES.slice(p.start, p.end), SEP16_CALL)
})

Deno.test('acceptance 1 · Sep 16: both medicines are found', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  const decided: string[] = body.summary.decided.map((l: Json) => l.text)
  assert(decided.some((t) => t.includes('Motozol')))
  assert(decided.some((t) => t.includes('Pred')))
})

Deno.test('acceptance 1 · Sep 16: no recheck date; Not written down lists it and both course lengths', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  const items: string[] = body.summary.gaps.items
  assertEquals(body.summary.gaps.heading, COPY.gaps)
  assert(items.includes(COPY.gapRecheck), 'the recheck gap is listed')
  assert(items.includes('Pred: how long it runs after the first 10d'), 'the course after the first 10 days')
  assert(items.includes('Motozol: how long it runs'), 'the length of the other')
  assert(!items.some(isCallGap), 'a call instruction was written down')
  assertEquals(body.summary.gaps.end, COPY.gapEnd)
})

Deno.test('acceptance 1 · Sep 16: a sorter that offers "10d full strength" as the course, or a date, fills nothing', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FILLS_GAPS, SEP16_QUESTIONS)
  const items: string[] = body.summary.gaps.items
  assert(items.includes(COPY.gapRecheck))
  assert(items.includes('Pred: how long it runs after the first 10d'))
})

Deno.test('acceptance 1 · Sep 16: a sorter that drops the call line still leaves I4\'s line pointing at it', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_DROPS_CALL, SEP16_QUESTIONS)
  assertEquals(body.summary.calls.length, 0)
  const at = SEP16_NOTES.indexOf(SEP16_CALL)
  const hit = body.summary.scan.find((s: Json) => s.pointer.start === at)
  assert(hit, 'a fixed line points at the call sentence')
  assertEquals(SEP16_NOTES.slice(hit.pointer.start, hit.pointer.end), SEP16_CALL)
  // CUL-3050: the gap stays open, worded so it does not contradict the scan line above it.
  assert(body.summary.gaps.items.includes(COPY.gapCallMentioned))
})

Deno.test('acceptance 2 · Sep 16: the opinion appears once, whole, under You noted, and not on the card', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  assertEquals(body.summary.noted.map((l: Json) => l.text), [SEP16_OPINION])
  const all = JSON.stringify(body.summary)
  assertEquals(all.split("wasn't very concerned").length - 1, 1, 'once in the whole summary')
  const card = JSON.stringify(body.summary.card)
  assert(!card.includes('concerned'), 'never on the visit card (I8)')
  for (const section of ['found', 'decided', 'calls']) {
    assert(!JSON.stringify(body.summary[section]).includes('concerned'))
  }
})

Deno.test('acceptance 2 · an opinion keeps a following caveat sentence', async () => {
  const notes = SEP16_NOTES.replace('Can increase food as needed.', 'But if she keeps losing, bring her in. Can increase food as needed.')
  const { body } = await summarize(notes, SEP16_FAITHFUL, SEP16_QUESTIONS)
  assertEquals(body.summary.noted[0].text, `${SEP16_OPINION} But if she keeps losing, bring her in.`)
})

Deno.test('acceptance 3 · Nov 14: the summary says nothing was written down from the vet', async () => {
  const { body } = await summarize(NOV14_NOTES, NOV14_FAITHFUL, [], '2026-11-14')
  assertEquals(body.ok, true)
  assertEquals(body.summary.empty, COPY.empty)
  assertEquals(body.summary.found, [])
  assertEquals(body.summary.decided, [])
  assertEquals(body.summary.noted, [])
  assertEquals(body.summary.headline.text, 'Your visit on November 14, 2026')
  assert(!body.summary.tally.some((t: Json) => t.key === 'found' || t.key === 'decided'))
})

Deno.test('acceptance · Sep 16 questions: each with the answer the owner noted', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  assertEquals(body.summary.questions.map((q: Json) => q.answer), ['Both ears last time', 'Yes, to 12 weeks'])
  assertEquals(body.summary.tally.find((t: Json) => t.key === 'questions').count, 2)
})

Deno.test('acceptance · every tally number equals the lines drawn under it; zero is never drawn', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  const s = body.summary
  const count = (k: string) => s.tally.find((t: Json) => t.key === k)?.count ?? 0
  assertEquals(count('found'), s.found.length)
  assertEquals(count('decided'), s.decided.length)
  assertEquals(count('questions'), s.questions.length)
  assertEquals(count('not_written_down'), s.gaps.items.length)
  assert(s.tally.every((t: Json) => t.count > 0))
})

Deno.test('acceptance · every drawn notes line points at its own words', async () => {
  const { body } = await summarize(SEP16_NOTES, SEP16_FAITHFUL, SEP16_QUESTIONS)
  const s = body.summary
  for (const l of [...s.calls, ...s.found, ...s.decided, ...s.noted]) {
    assertEquals(SEP16_NOTES.slice(l.pointer.start, l.pointer.end), l.text)
  }
})
