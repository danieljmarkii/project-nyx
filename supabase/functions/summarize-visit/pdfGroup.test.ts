// CUL-3068: two PDFs in one paperwork entry each name their own page lines.
//
// The app gives each PDF its own entry; an owner can still regroup two with an UPDATE. Before
// this, a group's lines were deduped by text, so both PDFs' "Page 2 could not be checked ..."
// drew once and "Page 2" beside "Page 3" named neither file. Pure draw tests, no handler.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  checkFileForCall, COPY, drawSummary, type FileInfo, fileLines, fileMention, fromPdfPage, pdfComments, pdfLabel, pdfPagesLeftOut, pdfPagesRead,
  pdfSmallPrint, pdfSplit, pdfUnscanned, PDF_FACTS_LOST,
} from './draw.ts'
import type { PdfInfo } from './pdf.ts'
import { readLinkedFiles } from './sources.ts'
import { fakeClient, type FakeState, PET, VISIT } from './fake.testutil.ts'

function pdf(over: Partial<PdfInfo> = {}): PdfInfo {
  return {
    pageCount: 3, pagesRead: 3, smallPrintPages: [], splitPages: [], unscannedPages: [],
    comments: 0, attachments: 0, filledFields: 0, embeddedFiles: 0, ...over,
  }
}

function draw(filesRead: FileInfo[]) {
  return drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead, filesLeftOut: [], visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
}

const PAGE2 = pdf({ unscannedPages: [2], smallPrintPages: [2], splitPages: [2], pageCount: 14, pagesRead: 10 })

Deno.test('CUL-3068: a group of two PDFs, each with a page 2 warning, draws two page lines per warning, each naming its file', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Lab results', pdf: PAGE2 },
    { document_id: 'b', group_id: 'g', title: 'Lab results', pdf: PAGE2 },
  ])
  assertEquals(s.files.length, 1)
  const notes = s.files[0].notes
  for (const line of [pdfUnscanned([2]), pdfSmallPrint([2]), pdfSplit([2]), pdfPagesRead(10, 14)]) {
    assert(!notes.includes(line), `an unnamed page line survived: ${line}`)
    assert(notes.includes(`${pdfLabel(1)}: ${line}`), `PDF 1 lost: ${line}`)
    assert(notes.includes(`${pdfLabel(2)}: ${line}`), `PDF 2 lost: ${line}`)
  }
  // The check line is the section's: said once, never labelled.
  assertEquals(notes.filter((n) => n === COPY.checkPaperForCall).length, 1)
  assert(!notes.some((n) => n.endsWith(COPY.checkPaperForCall) && n !== COPY.checkPaperForCall))
  // Distinct text, so SummaryView's text keys never collide.
  assertEquals(new Set(notes).size, notes.length)
  // The attention section still points at the paperwork, counting its PDFs (CUL-3081), and
  // the call gap stays open.
  assert(s.scan.some((l) => l.text === `Check both PDFs in Lab results for when to call.`))
  assert(s.gaps!.items.includes(COPY.gapCall))
  // The cut at page 10 names each PDF too, instead of one line twice.
  assertEquals(s.gaps!.pagesNotRead, [
    pdfPagesLeftOut('Lab results', 10, 14, pdfLabel(1)),
    pdfPagesLeftOut('Lab results', 10, 14, pdfLabel(2)),
  ])
  assertEquals(s.gaps!.pagesNotRead[1], 'Lab results, PDF 2, pages 11 to 14')
})

Deno.test('CUL-3068: page 2 beside page 3 says which PDF holds which', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Discharge', pdf: pdf({ unscannedPages: [2] }) },
    { document_id: 'b', group_id: 'g', title: 'Discharge', pdf: pdf({ unscannedPages: [3] }) },
  ])
  assertEquals(s.files[0].notes, [
    `PDF 1: ${pdfUnscanned([2])}`,
    COPY.checkPaperForCall,
    `PDF 2: ${pdfUnscanned([3])}`,
  ])
  assertEquals(s.files[0].notes[0], 'PDF 1: Page 2 could not be checked for when to call. Check it against the paper.')
})

Deno.test('CUL-3068: the "in this file" lines name their PDF too, so two notes lines never merge', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Forms', pdf: pdf({ comments: 1 }) },
    { document_id: 'b', group_id: 'g', title: 'Forms', pdf: pdf({ comments: 1 }) },
  ])
  assertEquals(s.files[0].notes, [COPY.checkPaperForCall, `PDF 1: ${pdfComments(1)}`, `PDF 2: ${pdfComments(1)}`])
})

Deno.test('CUL-3068: a group holding one PDF draws its page lines exactly as today', () => {
  const one = draw([{ document_id: 'a', group_id: 'g', title: 'Lab results', pdf: PAGE2 }])
  assertEquals(one.files[0].notes, fileLines(PAGE2))
  assertEquals(one.files[0].notes, [
    pdfUnscanned([2]), COPY.checkPaperForCall, pdfPagesRead(10, 14), pdfSmallPrint([2]), pdfSplit([2]),
  ])
  assertEquals(one.gaps!.pagesNotRead, ['Lab results, pages 11 to 14'])
  // A photo beside the one PDF changes nothing: the label counts PDFs, not files.
  const withPhoto = draw([
    { document_id: 'p', group_id: 'g', title: 'Lab results' },
    { document_id: 'a', group_id: 'g', title: 'Lab results', pdf: PAGE2 },
  ])
  assertEquals(withPhoto.files[0].notes, [COPY.checkPaperForCall, pdfUnscanned([2]), pdfPagesRead(10, 14), pdfSmallPrint([2]), pdfSplit([2])])
  assertEquals(withPhoto.gaps!.pagesNotRead, ['Lab results, pages 11 to 14'])
})

Deno.test('CUL-3068: two PDFs in two entries stay unlabelled; the label is per entry', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g1', title: 'Lab results', pdf: PAGE2 },
    { document_id: 'b', group_id: 'g2', title: 'Discharge', pdf: PAGE2 },
  ])
  assertEquals(s.files.map((f) => f.notes), [fileLines(PAGE2), fileLines(PAGE2)])
})

Deno.test('CUL-3068 adv 1: the server reads a group in the app\'s order, with a tiebreak, so "PDF 2" is the second the owner sees', async () => {
  const state: FakeState = { uid: null, tables: { vet_documents: [] }, storage: {}, calls: [], downloads: [], rpcs: [], rpcResult: { data: null, error: null } }
  await readLinkedFiles(fakeClient(state), VISIT, PET)
  const read = state.calls.find((c) => c.table === 'vet_documents')!
  // lib/vetDocumentDetail.ts orders a group by page_index, created_at; regrouped PDFs tie on
  // page_index 0, so created_at decides, and id keeps a tie from flipping between reads.
  assertEquals(read.orders, ['document_group_id', 'page_index', 'created_at', 'id'])
})

Deno.test('CUL-3068 adv 1: a PDF whose page facts are missing keeps its place, so the next PDF is still "PDF 2"', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true },
    { document_id: 'b', group_id: 'g', title: 'Lab results', isPdf: true, pdf: pdf({ unscannedPages: [2] }) },
  ])
  // CUL-3073: the fact-less PDF 1 now says so, under its own number.
  assertEquals(s.files[0].notes, [`PDF 1: ${PDF_FACTS_LOST}`, COPY.checkPaperForCall, `PDF 2: ${pdfUnscanned([2])}`])
})

Deno.test('CUL-3068 adv 2: a PDF the owner left out still holds its number, so the last PDF of three is "PDF 3"', () => {
  const s = drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [
      { document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true, position: 0, pdf: pdf() },
      { document_id: 'c', group_id: 'g', title: 'Lab results', isPdf: true, position: 2, pdf: pdf({ unscannedPages: [2] }) },
    ],
    filesLeftOut: [{ document_id: 'b', group_id: 'g', title: 'Lab results', isPdf: true, position: 1 }],
    visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(s.files[0].notes, [COPY.checkPaperForCall, `PDF 3: ${pdfUnscanned([2])}`])
})

Deno.test('CUL-3068 adv 2: one PDF read beside one left out in the same entry is still named', () => {
  const s = drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [{ document_id: 'b', group_id: 'g', title: 'Lab results', isPdf: true, position: 1, pdf: pdf({ unscannedPages: [2] }) }],
    filesLeftOut: [{ document_id: 'a', group_id: 'g', title: 'Lab results', isPdf: true, position: 0 }],
    visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(s.files[0].notes, [`PDF 2: ${pdfUnscanned([2])}`, COPY.checkPaperForCall])
})

// ── CUL-3081 (PM ruling C2, 2026-12-09): the summary sends the owner to every PDF in the entry ──

const checks = (s: ReturnType<typeof draw>) => s.scan.filter((l) => /^Check .* for when to call\.$/.test(l.text))

Deno.test('CUL-3081: an entry of two PDFs carries one check line that counts both and lands on the entry', () => {
  const s = draw([
    { document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() },
    { document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf({ unscannedPages: [2, 3] }) },
  ])
  assertEquals(checks(s), [{ text: 'Check both PDFs in Discharge papers for when to call.', pointer: { source: 'file', document_id: 'a' } }])
  // No page on the pointer: it opens the entry, where Files in this entry lists both PDFs.
  assertEquals('page' in checks(s)[0].pointer!, false)
  // PDF 2's own warning is still drawn in the section, under its label.
  assert(s.files[0].notes.includes(`PDF 2: ${pdfUnscanned([2, 3])}`))
})

Deno.test('CUL-3081: three PDFs, one left out, are all counted; the left-out one is still on the paper', () => {
  const s = drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [
      { document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, position: 0, pdf: pdf() },
      { document_id: 'c', group_id: 'g', title: 'Discharge papers', isPdf: true, position: 2, pdf: pdf() },
    ],
    filesLeftOut: [{ document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, position: 1 }],
    visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(checks(s).map((l) => l.text), ['Check all 3 PDFs in Discharge papers for when to call.'])
})

Deno.test('CUL-3081: an entry with one PDF reads exactly as today, and so does one holding a photo', () => {
  const one = draw([{ document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() }])
  assertEquals(checks(one), [{ text: 'Check Discharge papers for when to call.', pointer: { source: 'file', document_id: 'a' } }])
  assertEquals(checkFileForCall('Discharge papers'), 'Check Discharge papers for when to call.')
  // A photo run is one file to the app and uncountable here: the line names the entry whole.
  const mixed = draw([
    { document_id: 'p', group_id: 'g', title: 'Discharge papers' },
    { document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() },
    { document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() },
  ])
  assertEquals(checks(mixed).map((l) => l.text), ['Check Discharge papers for when to call.'])
  // Two one-PDF entries each keep their own uncounted line.
  const two = draw([
    { document_id: 'a', group_id: 'g1', title: 'Lab results', isPdf: true, pdf: pdf() },
    { document_id: 'b', group_id: 'g2', title: 'Discharge papers', isPdf: true, pdf: pdf() },
  ])
  assertEquals(checks(two).map((l) => l.text), ['Check Lab results for when to call.', 'Check Discharge papers for when to call.'])
})

Deno.test('CUL-3081: every line from a multi-PDF entry names its PDF; one PDF reads as today', () => {
  const lines = [
    { source: 'file' as const, kind: 'found' as const, quote: 'Bloodwork within range', document_id: 'b', page: 2 },
    { source: 'file' as const, kind: 'call' as const, quote: 'Call us if vomiting returns', document_id: 'b', page: 2 },
    { source: 'file' as const, kind: 'found' as const, quote: 'Weight steady today', document_id: 'b' },
    { source: 'file' as const, kind: 'file' as const, quote: 'lethargy', document_id: 'b', page: 3 },
  ]
  const two = drawSummary({
    lines, notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [
      { document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() },
      { document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() },
    ],
    filesLeftOut: [], visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(two.files[0].lines[0].note, 'From PDF 2, page 2. Read from a picture of the page, so check it against the paper.')
  assertEquals(two.files[0].lines[0].note, fromPdfPage(2, 'PDF 2'))
  assertEquals(two.files[0].lines[1].note, `PDF 2: ${COPY.fromPdf}`)
  assertEquals(two.calls[0].note, fromPdfPage(2, 'PDF 2'))
  assertEquals(two.calls[0].pointer, { source: 'file', document_id: 'b', page: 2 })
  assert(two.scan.some((l) => l.text === 'Discharge papers, PDF 2 mentions “lethargy” on page 3. Check what it says about when to call.'))

  const one = drawSummary({
    lines, notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [{ document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, pdf: pdf() }],
    filesLeftOut: [], visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(one.files[0].lines[0].note, 'From page 2. Read from a picture of the page, so check it against the paper.')
  assertEquals(one.files[0].lines[1].note, COPY.fromPdf)
  assertEquals(one.calls[0].note, fromPdfPage(2))
  assert(one.scan.some((l) => l.text === fileMention('Discharge papers', 'lethargy', 3)))
})

Deno.test('CUL-3081 adv 1: a file in both lists is counted once', () => {
  const a: FileInfo = { document_id: 'a', group_id: 'g', title: 'Discharge papers', isPdf: true, position: 0, pdf: pdf() }
  const b: FileInfo = { document_id: 'b', group_id: 'g', title: 'Discharge papers', isPdf: true, position: 1, pdf: pdf() }
  const s = drawSummary({
    lines: [], notes: null, notesRead: true, questionsRead: true, questions: [],
    filesRead: [a, b], filesLeftOut: [{ ...a, pdf: undefined }],
    visitedAt: '2026-12-01', reason: null, petName: 'Nyx',
  })
  assertEquals(checks(s).map((l) => l.text), ['Check both PDFs in Discharge papers for when to call.'])
})
