// CUL-3073: a PDF whose stored page facts cannot be read back still tells the owner to check it.
//
// The manifest keeps, per PDF, which pages could not be checked for when to call, which had
// small print or were split, and where the read stopped at page 10. A damaged entry reads back
// as no facts (pdfInfoOf returns null), and before this every one of those warnings dropped
// silently. Pure draw tests; the handler path is pinned in pdf.test.ts.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  COPY, drawSummary, type FileInfo, fileLines, PDF_FACTS_LOST, pdfFactsLostGap, pdfLabel, pdfUnscanned,
} from './draw.ts'
import { type PdfInfo, PDF_PAGES_READ } from './pdf.ts'
import type { StoredLine } from './validate.ts'

function pdf(over: Partial<PdfInfo> = {}): PdfInfo {
  return {
    pageCount: 3, pagesRead: 3, smallPrintPages: [], splitPages: [], unscannedPages: [],
    comments: 0, attachments: 0, filledFields: 0, embeddedFiles: 0, ...over,
  }
}

function draw(filesRead: FileInfo[], lines: StoredLine[] = []) {
  return drawSummary({
    lines, notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead, filesLeftOut: [], visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
}

Deno.test('CUL-3073: a read PDF with no facts leads with the check-all line and opens its gap', () => {
  const s = draw([{ document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true }])
  assertEquals(s.files[0].notes, [PDF_FACTS_LOST, COPY.checkPaperForCall])
  assertEquals(s.files[0].notes[0], 'Which pages of this PDF were read could not be shown. Check all of it against the paper.')
  assertEquals(s.gaps!.heading, COPY.gapsPartial)
  assertEquals(s.gaps!.pagesNotRead, [pdfFactsLostGap('Lab results')])
  // The app appends "were not read." (constants/visitSummaryCopy.ts PAGES_NOT_READ); the entry reads with it.
  assertEquals(`${s.gaps!.pagesNotRead[0]} were not read.`, 'Lab results, any pages past page 10 were not read.')
  // Nothing it said before goes: the attention line and the call gap stand.
  assert(s.scan.some((l) => l.text === 'Check Lab results for when to call.'))
  assert(s.gaps!.items.includes(COPY.gapCall))
})

Deno.test('CUL-3073: in an entry with two PDFs the line and the gap lead with its number', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true, pdf: pdf({ unscannedPages: [2] }) },
    { document_id: 'b', group_id: 'g', title: 'Lab results', isPdf: true },
  ])
  assertEquals(s.files[0].notes, [`PDF 1: ${pdfUnscanned([2])}`, COPY.checkPaperForCall, `${pdfLabel(2)}: ${PDF_FACTS_LOST}`])
  assertEquals(s.gaps!.pagesNotRead, ['Lab results, PDF 2, any pages past page 10'])
})

Deno.test('CUL-3073: a PDF with sound facts, and a photo, draw exactly as before', () => {
  const sound = pdf({ unscannedPages: [2], pageCount: 14, pagesRead: 10 })
  const s = draw([{ document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true, pdf: sound }])
  assertEquals(s.files[0].notes, fileLines(sound))
  assert(!s.files[0].notes.some((n) => n.includes(PDF_FACTS_LOST)))
  assertEquals(s.gaps!.pagesNotRead, ['Lab results, pages 11 to 14'])
  const full = draw([{ document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true, pdf: pdf() }])
  assertEquals(full.files[0].notes, [COPY.checkPaperForCall])
  assertEquals(full.gaps!.pagesNotRead, [])
  const photo = draw([{ document_id: 'p', group_id: 'g', title: 'Discharge' }])
  assertEquals(photo.files[0].notes, [COPY.checkPaperForCall])
  assertEquals(photo.gaps!.pagesNotRead, [])
})

Deno.test('CUL-3073: a page-less line from a fact-less PDF says it was read from the PDF, not a photo', () => {
  const s = draw(
    [{ document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true }],
    [{ kind: 'found', source: 'file', document_id: 'a', quote: 'ANALYTE 4.9', unchecked: true } as StoredLine],
  )
  assertEquals(s.files[0].lines[0].note, COPY.fromPdf)
})

Deno.test('CUL-3073 adv 2: the read cap is 10; raising it needs the stored entries and the lost-facts gap to move with it', () => {
  // A stored entry carries pages_read = min(page_count, cap) for the cap it was written under,
  // and pdfInfoOf checks it against today's cap; pdfFactsLostGap names pages past today's cap.
  // Raise PDF_PAGES_READ and older summaries would say "past page 20" over a read that stopped
  // at 10. Change this test only alongside a manifest version that keeps each entry's own cap.
  assertEquals(PDF_PAGES_READ, 10)
  assertEquals(pdfFactsLostGap('Lab results'), 'Lab results, any pages past page 10')
})
