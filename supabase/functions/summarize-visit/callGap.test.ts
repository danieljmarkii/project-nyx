// CUL-3050: the "When to call" gap never reads as the opposite of I4's scan line above it.
//
// When no call line passes isCallInstruction but the scan found call words, the visit card and
// the summary draw "Your notes mention “give her a call”" in When to call. Listing "When to
// call" under Not written down beneath it read as a contradiction. The gap now reads "A clear
// line on when to call": still open, still counted, so nothing about it is quieter. Pure draw
// tests; every case drives the real drawSummary.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { checkFileForCall, COPY, drawSummary, type DrawInput } from './draw.ts'
import type { StoredLine } from './validate.ts'

function draw(over: Partial<DrawInput> = {}) {
  return drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [], filesLeftOut: [], visitedAt: '2026-12-01', reason: null, petName: 'Nyx', ...over,
  })
}

const notGap = (count: { key: string; count: number }[]) => count.find((t) => t.key === 'not_written_down')?.count

Deno.test('CUL-3050: call words in the notes and no call line: the gap is reworded, never dropped', () => {
  const notes = 'Ears look better. Give her a call if the cough is back.'
  const s = draw({ notes })
  assertEquals(s.scan.length, 1, 'the scan line stands')
  assert(s.scan[0].text.includes('call'))
  assert(!s.gaps!.items.includes(COPY.gapCall), 'never "When to call" under the scan line')
  assertEquals(s.gaps!.items[0], COPY.gapCallMentioned)
  // Same count as before the fix: the gap is still a gap.
  const before = draw({ notes: 'Ears look better.' })
  assertEquals(notGap(s.tally), notGap(before.tally))
  assertEquals(before.gaps!.items[0], COPY.gapCall)
})

Deno.test('CUL-3050: no call words anywhere: "When to call" reads as today', () => {
  const s = draw({ notes: 'Weight 8.2 lbs. Ears clean.' })
  assertEquals(s.scan, [])
  assertEquals(s.gaps!.items[0], COPY.gapCall)
})

Deno.test('CUL-3050: the always-on paperwork check line is not a scan match', () => {
  const s = draw({ filesRead: [{ document_id: 'd', group_id: 'g', title: 'Invoice' }] })
  assertEquals(s.scan.map((l) => l.text), [checkFileForCall('Invoice')])
  assertEquals(s.gaps!.items[0], COPY.gapCall, 'a photo read with nothing found keeps the plain gap')
})

Deno.test('CUL-3050: call words in a noted answer reword the gap', () => {
  const s = draw({ questions: [{ id: 'q1', text: 'Is the cough normal?', answer: 'Call if it lasts past Friday.' }] })
  assertEquals(s.scan.length, 1)
  assertEquals(s.gaps!.items[0], COPY.gapCallMentioned)
})

Deno.test('CUL-3050: a paperwork mention of call words rewords the gap', () => {
  const line: StoredLine = { source: 'file', kind: 'file', quote: 'call us with any concerns', document_id: 'd', unchecked: true }
  const s = draw({ lines: [line], filesRead: [{ document_id: 'd', group_id: 'g', title: 'Discharge' }] })
  assert(s.scan.some((l) => l.text.startsWith('Discharge mentions')))
  assertEquals(s.gaps!.items[0], COPY.gapCallMentioned)
})

Deno.test('CUL-3050: a demoted call line (an opinion) with scan words elsewhere rewords; a real call closes the gap', () => {
  const notes = "The vet wasn't worried. Bring her back in if she stops eating."
  const opinion: StoredLine = { source: 'notes', kind: 'call', quote: "The vet wasn't worried.", start: 0, end: 23 }
  const s = draw({ notes, lines: [opinion] })
  assertEquals(s.scan.length, 1, 'the uncovered call sentence is scanned')
  assertEquals(s.gaps!.items[0], COPY.gapCallMentioned)

  const call: StoredLine = { source: 'notes', kind: 'call', quote: 'Bring her back in if she stops eating.', start: 24, end: notes.length }
  const closed = draw({ notes, lines: [call] })
  assert(!closed.gaps?.items.includes(COPY.gapCall))
  assert(!closed.gaps?.items.includes(COPY.gapCallMentioned))
})

Deno.test('CUL-3050: every other gap line reads as today', () => {
  const notes = 'Give her a call if the cough is back.'
  const s = draw({ notes })
  const plain = draw({ notes: 'Nothing here.' })
  assertEquals(s.gaps!.items.slice(1), plain.gaps!.items.slice(1))
  assertEquals(s.gaps!.heading, plain.gaps!.heading)
  assertEquals(s.gaps!.end, plain.gaps!.end)
})
