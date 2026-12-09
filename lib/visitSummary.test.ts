// The phone's half of the visit summary (CUL-3026): the decoder, build rules 1, 2 and 4, the
// sheet's limits, and the one call's body.

const mockInvoke = jest.fn();
const mockDeleteChain = {
  delete: jest.fn(),
  eq: jest.fn(),
  select: jest.fn(),
};
jest.mock('./supabase', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    from: jest.fn(() => mockDeleteChain),
  },
}));
const mockGetAll = jest.fn();
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: (...a: unknown[]) => mockGetAll(...a) }) }));

import {
  blockOf,
  callSummarizeVisit,
  decodeResponse,
  rowHistory,
  updateTicks,
  defaultTicks,
  deleteVisitSummary,
  fileSourceHref,
  findQuoteSpan,
  quotedWords,
  readVisitFiles,
  sendSetOf,
  tickRowsFor,
  type LocalVisitFile,
  type PdfPlan,
  decodePlan,
  mayOffer,
} from './visitSummary';
import { sentToLine } from '../constants/visitSummaryCopy';
import { summaryFixture } from '../components/visitSummary/fixtures.testutil';

const photo = (groupId: string, pages = 1, extra: Partial<LocalVisitFile> = {}): LocalVisitFile => ({
  groupId, title: `File ${groupId}`, ids: Array.from({ length: pages }, (_, i) => `${groupId}-p${i}`), pages, kind: 'photo', uploaded: true, ...extra,
});

describe('decodeResponse: an unknown result is never "no summary" (build rule 8)', () => {
  it('reads a summary, none, and every refusal code', () => {
    expect(decodeResponse({ ok: true, summary: summaryFixture() }).kind).toBe('summary');
    expect(decodeResponse({ ok: true, summary: null })).toEqual({ kind: 'none' });
    expect(decodeResponse({ ok: false, reason: 'cap_reached' })).toEqual({ kind: 'refused', reason: 'cap_reached' });
    expect(decodeResponse({ ok: false, reason: 'flag_off' })).toEqual({ kind: 'refused', reason: 'flag_off' });
  });

  it('fails on an unknown reason, a malformed summary, a missing body and a partial summary', () => {
    expect(decodeResponse({ ok: false, reason: 'something_new' })).toEqual({ kind: 'failed' });
    expect(decodeResponse(null)).toEqual({ kind: 'failed' });
    expect(decodeResponse({ ok: true })).toEqual({ kind: 'failed' });
    const partial = { ...summaryFixture(), calls: [{ text: 'call us', pointer: { source: 'nowhere' } }] };
    expect(decodeResponse({ ok: true, summary: partial })).toEqual({ kind: 'failed' });
  });
});

describe('findQuoteSpan: a quote is found again by its words, never its stored offset (build rule 1)', () => {
  const quote = 'call if she is still coughing';
  const notes = `Pred 10d. ${quote}. Recheck ears.`;
  const at = notes.indexOf(quote);

  it('finds the words where they are', () => {
    expect(findQuoteSpan(notes, quote, at)).toEqual({ start: at, end: at + quote.length });
  });

  it('an insert before moves the words: they are found at their new place, not the old offset', () => {
    const edited = `Weight 8.22 lbs. ${notes}`;
    const span = findQuoteSpan(edited, quote, at);
    expect(span).not.toBeNull();
    expect(edited.slice(span!.start, span!.end)).toBe(quote);
    expect(span!.start).not.toBe(at);
  });

  it('an edit inside the words reads as removed', () => {
    expect(findQuoteSpan(notes.replace('still', 'really'), quote, at)).toBeNull();
  });

  it('a removal reads as removed, and null notes do too', () => {
    expect(findQuoteSpan(notes.replace(quote, ''), quote, at)).toBeNull();
    expect(findQuoteSpan(null, quote, 0)).toBeNull();
  });

  it('two places with the same words: the one nearest the server offset wins', () => {
    const twice = `${quote}. Then later: ${quote}.`;
    const second = twice.lastIndexOf(quote);
    expect(findQuoteSpan(twice, quote, second - 3)?.start).toBe(second);
    expect(findQuoteSpan(twice, quote, 0)?.start).toBe(0);
  });

  it('a scan line names its words in curly quotes', () => {
    expect(quotedWords('Your notes mention “ER”. Check what they say about when to call.')).toBe('ER');
    expect(quotedWords('No quote here')).toBeNull();
  });
});

describe('the sheet: a tick always means sent (the PM\'s reaction to round 6: A)', () => {
  it('ticks everything sendable by default; a PDF the plan has not answered and an unuploaded file are unticked with a fixed reason', () => {
    const rows = tickRowsFor({
      notes: 'Some notes',
      questionCount: 2,
      files: [photo('a'), photo('b', 1, { kind: 'pdf' }), photo('c', 1, { uploaded: false })],
    });
    const ticked = defaultTicks(rows);
    expect([...ticked]).toEqual(['notes', 'questions', 'file:a']);
    expect(blockOf(rows[3], rows, ticked)).toEqual({ kind: 'fixed', reason: 'pdf_checking' });
    expect(blockOf(rows[4], rows, ticked)).toEqual({ kind: 'fixed', reason: 'not_uploaded' });
  });

  it('a PDF the plan clears is ticked by the same rule as a photo; a refused one keeps its reason (CUL-3029)', () => {
    const files = [photo('a'), photo('b', 1, { kind: 'pdf' }), photo('c', 1, { kind: 'pdf' })];
    const pdfPlans = new Map<string, PdfPlan>([
      ['b-p0', { pictures: 10, pageCount: 40, pagesRead: 10 }],
      ['c-p0', { refusal: 'pdf_locked' }],
    ]);
    const rows = tickRowsFor({ notes: null, questionCount: 0, files, pdfPlans });
    const ticked = defaultTicks(rows);
    expect([...ticked]).toEqual(['file:a', 'file:b']);
    expect(blockOf(rows[2], rows, ticked)).toEqual({ kind: 'fixed', reason: 'pdf_locked' });
    // The foot names the pages sent.
    expect(sendSetOf(rows, ticked).fileTitles).toEqual(['File a', 'File b pages 1 to 10']);
    expect(mayOffer(rows[1])).toBe(true);
    expect(mayOffer(rows[2])).toBe(false);
  });

  it('a PDF counts its pictures, pieces included, against the 20, and is held back whole past it', () => {
    const files = [photo('a', 14), photo('b', 1, { kind: 'pdf' })];
    const pdfPlans = new Map<string, PdfPlan>([['b-p0', { pictures: 9, pageCount: 3, pagesRead: 3 }]]);
    const rows = tickRowsFor({ notes: null, questionCount: 0, files, pdfPlans });
    const ticked = defaultTicks(rows);
    expect([...ticked]).toEqual(['file:a']);
    expect(blockOf(rows[1], rows, ticked)).toEqual({ kind: 'pictures', pages: 9, pieces: true });
  });

  it('the plan decoder fails closed on a body it does not recognise', () => {
    expect(decodePlan({ ok: true, plan: { pdfs: [{ document_id: 'x', pictures: 2, page_count: 2, pages_read: 2 }] } }))
      .toEqual(new Map([['x', { pictures: 2, pageCount: 2, pagesRead: 2 }]]));
    expect(decodePlan({ ok: true, plan: { pdfs: [{ document_id: 'x', refusal: 'something_new' }] } }))
      .toEqual(new Map([['x', { refusal: 'file_unreadable' }]]));
    expect(decodePlan({ ok: true, plan: { pdfs: [{ document_id: 'x', pictures: 0, page_count: 2, pages_read: 2 }] } })).toBeNull();
    expect(decodePlan({ ok: false, reason: 'consent_needed' })).toBeNull();
  });

  it('a file line from a PDF opens the document at its page', () => {
    expect(fileSourceHref({ source: 'file', document_id: 'd', page: 3 }, 'g')).toBe('/vet-document/g?doc=d&page=3');
    expect(fileSourceHref({ source: 'file', document_id: 'd' }, 'g')).toBe('/vet-document/g?doc=d');
    expect(fileSourceHref({ source: 'file', document_id: 'd', page: 0 }, 'g')).toBe('/vet-document/g?doc=d');
  });

  it('names the pointer\'s own file, so the second PDF in an entry is never read as the first (CUL-3072)', () => {
    const first = fileSourceHref({ source: 'file', document_id: 'pdf-1', page: 2 }, 'g');
    const second = fileSourceHref({ source: 'file', document_id: 'pdf-2', page: 2 }, 'g');
    expect(first).toBe('/vet-document/g?doc=pdf-1&page=2');
    expect(second).toBe('/vet-document/g?doc=pdf-2&page=2');
    expect(first).not.toBe(second);
    // An id is a value in the query, never a second parameter.
    expect(fileSourceHref({ source: 'file', document_id: 'a&page=9' }, 'g')).toBe('/vet-document/g?doc=a%26page%3D9');
  });

  it('offers no notes row for empty notes and no questions row for none', () => {
    expect(tickRowsFor({ notes: '   ', questionCount: 0, files: [] })).toEqual([]);
  });

  it('a file that would pass 20 pages is unticked with the picture limit; unticking another makes room', () => {
    const rows = tickRowsFor({ notes: null, questionCount: 0, files: [photo('a', 14), photo('b', 9)] });
    const ticked = defaultTicks(rows);
    expect([...ticked]).toEqual(['file:a']);
    expect(blockOf(rows[1], rows, ticked)).toEqual({ kind: 'pictures', pages: 9, pieces: false });
    expect(blockOf(rows[1], rows, new Set())).toBeNull();
  });

  it('a seventh file is unticked with the six file limit', () => {
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((g) => photo(g));
    const rows = tickRowsFor({ notes: null, questionCount: 0, files });
    const ticked = defaultTicks(rows);
    expect(ticked.size).toBe(6);
    expect(blockOf(rows[6], rows, ticked)).toEqual({ kind: 'six_files' });
  });

  it('the send set is the tick set: every page of a ticked file, nothing of an unticked or blocked one', () => {
    const rows = tickRowsFor({ notes: 'n', questionCount: 1, files: [photo('a', 2), photo('b'), photo('c', 1, { kind: 'pdf' })] });
    const ticked = new Set(['notes', 'file:a', 'file:c']);
    const taps = new Map([['questions', false], ['file:b', false]]);
    expect(sendSetOf(rows, ticked, { taps })).toEqual({
      notes: true, questions: false, document_ids: ['a-p0', 'a-p1'], fileTitles: ['File a'],
      // The owner unticked the questions and file b; the PDF could never be sent, so it is not theirs.
      leftOut: { notes: false, questions: true, document_ids: ['b-p0'] },
    });
    // With no record of the owner's taps, nothing is left out.
    expect(sendSetOf(rows, ticked).leftOut).toEqual({ notes: false, questions: false, document_ids: [] });
  });
});

describe('the foot is built from the send set (build rule 2)', () => {
  it('B3\'s shape: notes, then each file, then the people line', () => {
    expect(sentToLine({ notes: true, questions: false, files: ['Lab results', 'Discharge instructions'] })).toBe(
      "Sent to Anthropic's AI to write the summary: your notes, Lab results and Discharge instructions. Paperwork can name the people who wrote it.",
    );
    expect(sentToLine({ notes: false, questions: true, files: [] })).toBe(
      "Sent to Anthropic's AI to write the summary: your questions. Paperwork can name the people who wrote it.",
    );
    expect(sentToLine({ notes: false, questions: false, files: [] })).toBe('');
  });

  it('a file that is not in the send set is never named', () => {
    const rows = tickRowsFor({ notes: 'n', questionCount: 0, files: [photo('a'), photo('b', 1, { kind: 'pdf', title: 'Hospital record' })] });
    const send = sendSetOf(rows, defaultTicks(rows));
    expect(sentToLine({ notes: send.notes, questions: send.questions, files: send.fileTitles })).not.toContain('Hospital record');
  });
});

describe('build rule 4: only this visit\'s pet\'s files', () => {
  it('reads keyed on the visit AND the pet, and drops a row of another pet', async () => {
    mockGetAll.mockResolvedValueOnce([
      { id: 'n1', document_group_id: 'g1', title: 'Nyx - Invoice', kind: 'invoice', document_date: null, mime_type: 'image/jpeg', synced: 1, pet_id: 'nyx' },
      { id: 'j1', document_group_id: 'g2', title: 'Juno - Invoice', kind: 'invoice', document_date: null, mime_type: 'image/jpeg', synced: 1, pet_id: 'juno' },
    ]);
    const files = await readVisitFiles('visit-1', 'nyx', (d) => d.title ?? 'Document');
    const [sql, args] = mockGetAll.mock.calls[0];
    expect(sql).toMatch(/WHERE vet_visit_id = \? AND pet_id = \? AND deleted_at IS NULL/);
    expect(args).toEqual(['visit-1', 'nyx']);
    expect(files.map((f) => f.title)).toEqual(['Nyx - Invoice']);
  });

  it('groups pages and calls a PDF a PDF and a half uploaded group not uploaded', async () => {
    mockGetAll.mockResolvedValueOnce([
      { id: 'a', document_group_id: 'g', title: null, kind: 'other', document_date: null, mime_type: 'image/png', synced: 1, pet_id: 'p' },
      { id: 'b', document_group_id: 'g', title: null, kind: 'other', document_date: null, mime_type: 'image/jpeg', synced: 0, pet_id: 'p' },
      { id: 'c', document_group_id: 'h', title: null, kind: 'other', document_date: null, mime_type: 'application/pdf', synced: 1, pet_id: 'p' },
    ]);
    const files = await readVisitFiles('v', 'p', () => 'Document');
    expect(files).toEqual([
      { groupId: 'g', title: 'Document', ids: ['a', 'b'], pages: 2, kind: 'photo', uploaded: false },
      { groupId: 'h', title: 'Document', ids: ['c'], pages: 1, kind: 'pdf', uploaded: true },
    ]);
  });
});

describe('the one call', () => {
  beforeEach(() => mockInvoke.mockReset());

  it('read sends the visit id only', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: null }, error: null });
    expect(await callSummarizeVisit('read', 'v1')).toEqual({ kind: 'none' });
    expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', { body: { action: 'read', visit_id: 'v1' } });
  });

  it('summarize sends exactly the send set', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { ok: false, reason: 'cap_reached' }, error: null });
    const r = await callSummarizeVisit('summarize', 'v1', {
      notes: true, questions: false, document_ids: ['d1'], fileTitles: ['x'],
      leftOut: { notes: false, questions: true, document_ids: ['d2'] },
    });
    expect(r).toEqual({ kind: 'refused', reason: 'cap_reached' });
    expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', {
      body: {
        action: 'summarize', visit_id: 'v1',
        read: { notes: true, questions: false, document_ids: ['d1'] },
        left_out: { notes: false, questions: true, document_ids: ['d2'] },
      },
    });
  });

  it('a transport error or a throw is failed, never none', async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { message: 'non-2xx' } });
    expect(await callSummarizeVisit('read', 'v1')).toEqual({ kind: 'failed' });
    mockInvoke.mockRejectedValueOnce(new Error('offline'));
    expect(await callSummarizeVisit('read', 'v1')).toEqual({ kind: 'failed' });
  });
});

describe('the owner\'s delete (§7.4)', () => {
  beforeEach(() => {
    mockDeleteChain.delete.mockReturnValue(mockDeleteChain);
    mockDeleteChain.eq.mockReturnValue(mockDeleteChain);
  });

  it('deletes by the visit AND its pet', async () => {
    mockDeleteChain.select.mockResolvedValueOnce({ data: [{ vet_visit_id: 'v1' }], error: null });
    expect(await deleteVisitSummary('v1', 'p1')).toBe('deleted');
    expect(mockDeleteChain.eq).toHaveBeenCalledWith('vet_visit_id', 'v1');
    expect(mockDeleteChain.eq).toHaveBeenCalledWith('pet_id', 'p1');
  });

  it('an error is failed, never said to have worked', async () => {
    mockDeleteChain.select.mockResolvedValueOnce({ data: null, error: { message: 'denied' } });
    expect(await deleteVisitSummary('v1', 'p1')).toBe('failed');
  });
});

describe('build rule 11: the one seam for a file line', () => {
  it('opens the file\'s page in Vet Files, or nothing when the file is gone', () => {
    expect(fileSourceHref({ source: 'file', document_id: 'd' }, 'g1')).toBe('/vet-document/g1?doc=d');
    expect(fileSourceHref({ source: 'file', document_id: 'd', page: 3 }, null)).toBeNull();
  });
});

describe('out of date and last time\'s ticks (CUL-3027, §4.3)', () => {
  const previous = { notes: 'read', questions: 'none', read: ['d1'], left_out: ['d2'] };

  it('the server\'s verdict and last time\'s ticks are decoded as sent', () => {
    const r = decodeResponse({ ok: true, summary: { ...summaryFixture(), stale: { kind: 'file', title: 'Lab' }, previous } });
    expect(r.kind === 'summary' && r.summary.stale).toEqual({ kind: 'file', title: 'Lab' });
    expect(r.kind === 'summary' && r.summary.previous).toEqual(previous);
    const q = decodeResponse({ ok: true, summary: { ...summaryFixture(), stale: { kind: 'questions' } } });
    expect(q.kind === 'summary' && q.summary.stale).toEqual({ kind: 'questions' });
  });

  it('a verdict the phone cannot read is a failure, never a summary drawn as current', () => {
    for (const stale of [{ kind: 'pages' }, { kind: 'file' }, { kind: 'file', title: '' }, 'notes', null]) {
      expect(decodeResponse({ ok: true, summary: { ...summaryFixture(), stale } })).toEqual({ kind: 'failed' });
    }
  });

  it('malformed earlier ticks are dropped, so Update falls back to everything ticked', () => {
    for (const bad of [{ ...previous, notes: true }, { ...previous, read: 'd1' }, { ...previous, left_out: [1] }]) {
      const r = decodeResponse({ ok: true, summary: { ...summaryFixture(), previous: bad } });
      expect(r.kind).toBe('summary');
      expect(r.kind === 'summary' && r.summary.previous).toBeUndefined();
    }
  });

  it('rowHistory: a file is read by any page, left out only if every page it had was, else new; a page added keeps its file\'s standing', () => {
    const rows = tickRowsFor({
      notes: 'n',
      questionCount: 1,
      files: [
        { groupId: 'g1', title: 'A', ids: ['d1', 'd1b'], pages: 2, kind: 'photo', uploaded: true },
        { groupId: 'g2', title: 'B', ids: ['d2', 'd2b'], pages: 2, kind: 'photo', uploaded: true },
        { groupId: 'g3', title: 'C', ids: ['d3'], pages: 1, kind: 'photo', uploaded: true },
      ],
    });
    const h = rowHistory(rows, previous as never);
    expect(Object.fromEntries(h)).toEqual({ notes: 'read', questions: 'new', 'file:g1': 'read', 'file:g2': 'left_out', 'file:g3': 'new' });
    expect([...updateTicks(rows, h)]).toEqual(['notes', 'questions', 'file:g1', 'file:g3']);
  });

  it('updateTicks keeps the first summary\'s limits: a new file past six is drawn unticked', () => {
    const files = Array.from({ length: 7 }, (_, i) => ({ groupId: `g${i}`, title: `F${i}`, ids: [`d${i}`], pages: 1, kind: 'photo' as const, uploaded: true }));
    const rows = tickRowsFor({ notes: null, questionCount: 0, files });
    const ticked = updateTicks(rows, rowHistory(rows, { notes: 'none', questions: 'none', read: [], left_out: [] }));
    expect(ticked.size).toBe(6);
    expect(ticked.has('file:g6')).toBe(false);
  });
});

describe('left out is the owner\'s act (adversarial pass 2, blocking 1)', () => {
  const big = (id: string, pages: number): LocalVisitFile => ({ groupId: id, title: id, ids: Array.from({ length: pages }, (_, i) => `${id}${i}`), pages, kind: 'photo', uploaded: true });
  const rows = tickRowsFor({ notes: 'n', questionCount: 1, files: [big('A', 15), big('B', 10)] });

  it('a file the picture limit held at opening is not left out when the owner unticks another to send less', () => {
    const opening = defaultTicks(rows);
    expect(opening.has('file:B')).toBe(false);
    const ticked = new Set(opening);
    ticked.delete('file:A');
    const send = sendSetOf(rows, ticked, { taps: new Map([['file:A', false]]) });
    expect(send.leftOut.document_ids).toEqual(Array.from({ length: 15 }, (_, i) => `A${i}`));
  });

  it('on an update, a new file the limit held is not left out; a file left out last time stays left out', () => {
    const history = rowHistory(rows, { notes: 'read', questions: 'left_out', read: ['A0'], left_out: [] });
    const opening = updateTicks(rows, history);
    expect(opening.has('file:B')).toBe(false);
    const ticked = new Set(opening);
    ticked.delete('file:A');
    const send = sendSetOf(rows, ticked, { taps: new Map([['file:A', false]]), history });
    expect(send.leftOut).toEqual({ notes: false, questions: true, document_ids: Array.from({ length: 15 }, (_, i) => `A${i}`) });
  });
});
