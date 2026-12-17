// The document screen opens the file a visit summary line came from (CUL-3072).
//
// An entry can hold two PDFs. A line read from the second one names that file and a page of it;
// before this, the route carried only the page, and the screen opened the entry's FIRST PDF at
// that number. These drive the real route string from `fileSourceHref` into the real screen.

import { act, fireEvent, render } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import { stageForShare } from '../../lib/storage';

let mockParams: Record<string, string> = {};
const mockPdfViewer = jest.fn();
let mockDetail: unknown = null;
// The screen's last focus callback, so a test can refocus it the way returning to it does.
let mockRefocus: (() => void) | null = null;

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true },
    useLocalSearchParams: () => mockParams,
    // Focus once on mount: the screen reads its document on focus.
    useFocusEffect: (cb: () => void) => {
      mockRefocus = cb;
      return useEffect(cb, [cb]);
    },
  };
});
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn().mockResolvedValue(true), shareAsync: jest.fn() }));
jest.mock('../../components/vetfiles/DocumentPdfViewer', () => ({
  DocumentPdfViewer: (props: { visible: boolean; uri: string | null }) => {
    mockPdfViewer(props);
    return null;
  },
}));
// The photo viewer and the ⋯ menu are read by their props: which pages the viewer is handed, and
// whether Add page is offered for the file on screen (CUL-3075).
const mockPhotoViewer = jest.fn();
const mockMoreMenu = jest.fn();
jest.mock('../../components/ui/PhotoViewer', () => ({
  PhotoViewer: (props: { visible: boolean; uris: (string | null)[]; initialIndex: number }) => {
    mockPhotoViewer(props);
    return null;
  },
}));
jest.mock('../../components/vetfiles/DocumentMoreMenu', () => ({
  DocumentMoreMenu: (props: { onAddPage?: () => void }) => {
    mockMoreMenu(props);
    return null;
  },
}));
jest.mock('../../lib/storage', () => ({
  compressForUpload: jest.fn(),
  getSignedUrls: jest.fn().mockResolvedValue(new Map()),
  stageForShare: jest.fn(),
}));
jest.mock('../../lib/sync', () => ({ syncPendingVetDocuments: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/vetDocumentDetail', () => ({
  ...jest.requireActual('../../lib/vetDocumentDetail'),
  readVetDocumentDetail: jest.fn(() => Promise.resolve(mockDetail)),
  readVetVisitOptions: jest.fn().mockResolvedValue([]),
  cacheVetDocumentPage: jest.fn(),
}));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]) }) }));
// Add another page (CUL-3084): the camera hands back one shot, and the insert lands in the rows the
// next read returns. The builder is the shipped one; only its durable-copy seam is stubbed.
const mockPick = jest.fn();
const mockInsert = jest.fn();
jest.mock('../../lib/vetDocumentPickers', () => ({ pickVetImages: (...a: unknown[]) => mockPick(...a) }));
jest.mock('../../lib/vetDocumentCapture', () => {
  const actual = jest.requireActual('../../lib/vetDocumentCapture');
  return {
    ...actual,
    buildVetDocumentRows: (input: object) => actual.buildVetDocumentRows({ ...input, persistFile: (uri: string) => uri }),
    insertVetDocumentRows: (rows: unknown[]) => mockInsert(rows),
  };
});
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), storage: { from: jest.fn() } } }));

import VetDocumentDetailScreen from './[id]';
import { buildVetDocumentDetail, type VetDocumentPageRow } from '../../lib/vetDocumentDetail';
import { fileSourceHref } from '../../lib/visitSummary';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

function row(id: string, createdAt: string, cached = true): VetDocumentPageRow {
  return {
    id,
    pet_id: 'nyx',
    document_group_id: 'g1',
    kind: 'lab_result',
    title: 'Bloodwork',
    document_date: '2026-11-30',
    notes: null,
    vet_visit_id: null,
    source_filename: `${id}.pdf`,
    // Not cached: the bytes live only in Storage, and the page waits on a signed URL.
    local_uri: cached ? `file:///${id}.pdf` : '',
    storage_path: `nyx/${id}.pdf`,
    mime_type: 'application/pdf',
    // A regrouped entry: every PDF is page_index 0, so created_at then id order them (#1700).
    page_index: 0,
    created_at: createdAt,
  };
}

// The order the screen reads them in, built by the shipped builder from rows the query returns.
const TWO_PDFS = buildVetDocumentDetail([row('pdf-a', '2026-12-01T10:00:00.000Z'), row('pdf-b', '2026-12-01T10:05:00.000Z')]);
const ONE_PDF = buildVetDocumentDetail([row('pdf-a', '2026-12-01T10:00:00.000Z')]);

/** Route params from the one seam's href, the way expo-router hands them to the screen. */
function paramsFrom(href: string): Record<string, string> {
  const [path, query = ''] = href.split('?');
  const out: Record<string, string> = { id: path.split('/').pop()! };
  new URLSearchParams(query).forEach((v, k) => { out[k] = v; });
  return out;
}

async function settle() {
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
}

function lastViewer(): { visible: boolean; uri: string | null } {
  const calls = mockPdfViewer.mock.calls;
  return calls[calls.length - 1][0];
}

beforeEach(() => {
  mockPdfViewer.mockClear();
});

it('a line read from the second PDF of a two-PDF entry opens that PDF at its page', async () => {
  mockDetail = TWO_PDFS;
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b', page: 3 }, 'g1')!);
  const { getByText } = render(<VetDocumentDetailScreen />);
  await settle();
  expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-b.pdf#page=3' }));
  // The viewer opened on the second file once, and never on the first.
  expect(mockPdfViewer.mock.calls.some(([p]) => p.visible && String(p.uri).startsWith('file:///pdf-a.pdf'))).toBe(false);
  // Share follows the file on screen.
  expect(getByText('Send page 2 of 2')).toBeTruthy();
});

it('a line read from the first PDF of a two-PDF entry opens the first PDF at its page', async () => {
  mockDetail = TWO_PDFS;
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-a', page: 2 }, 'g1')!);
  render(<VetDocumentDetailScreen />);
  await settle();
  expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-a.pdf#page=2' }));
});

it('a line from a one-PDF entry opens exactly as a page-only route did', async () => {
  mockDetail = ONE_PDF;
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-a', page: 4 }, 'g1')!);
  render(<VetDocumentDetailScreen />);
  await settle();
  const withDoc = mockPdfViewer.mock.calls.map(([p]) => ({ visible: p.visible, uri: p.uri }));

  mockPdfViewer.mockClear();
  mockParams = { id: 'g1', page: '4' };
  render(<VetDocumentDetailScreen />);
  await settle();
  const pageOnly = mockPdfViewer.mock.calls.map(([p]) => ({ visible: p.visible, uri: p.uri }));

  expect(withDoc[withDoc.length - 1]).toEqual({ visible: true, uri: 'file:///pdf-a.pdf#page=4' });
  expect(withDoc[withDoc.length - 1]).toEqual(pageOnly[pageOnly.length - 1]);
});

it('a line with no page opens the file without opening the viewer', async () => {
  mockDetail = TWO_PDFS;
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b' }, 'g1')!);
  const { getByText } = render(<VetDocumentDetailScreen />);
  await settle();
  expect(mockPdfViewer.mock.calls.every(([p]) => !p.visible)).toBe(true);
  expect(getByText('Send page 2 of 2')).toBeTruthy();
});

it('a file gone from the entry still opens the entry, and never opens another file at its page', async () => {
  mockDetail = TWO_PDFS;
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-gone', page: 3 }, 'g1')!);
  const { getByText } = render(<VetDocumentDetailScreen />);
  await settle();
  expect(getByText('Bloodwork')).toBeTruthy();
  expect(mockPdfViewer.mock.calls.every(([p]) => !p.visible)).toBe(true);
});

// Adversarial pass 1: the file is checked again when the page opens, not only once. Here the
// line's file has no copy on the phone, so its page waits for a signed URL that has not come,
// and a reload lands in that wait with the entry changed on another device.
const A = '2026-12-01T10:00:00.000Z';
const B = '2026-12-01T10:05:00.000Z';
const C = '2026-12-01T10:10:00.000Z';

async function refocus() {
  await act(async () => { mockRefocus?.(); });
  await settle();
}

function opened(): string[] {
  return mockPdfViewer.mock.calls.filter(([p]) => p.visible).map(([p]) => String(p.uri));
}

it('the line\'s file removed while its page waits: no other file opens at that page', async () => {
  mockDetail = buildVetDocumentDetail([row('pdf-a', A), row('pdf-b', B, false)]);
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b', page: 3 }, 'g1')!);
  const { getByText } = render(<VetDocumentDetailScreen />);
  await settle();
  expect(opened()).toEqual([]);
  mockDetail = buildVetDocumentDetail([row('pdf-a', A)]);
  await refocus();
  expect(opened()).toEqual([]);
  // A later pass, with the remaining file ready to open, still opens nothing: the page belonged to
  // the gone file, and the request went with it (adversarial pass 2).
  mockDetail = buildVetDocumentDetail([row('pdf-a', A)]);
  await refocus();
  expect(opened()).toEqual([]);
  // The entry is still there to read.
  expect(getByText('Bloodwork')).toBeTruthy();
});

it('an earlier file removed while the page waits: the page still opens on the line\'s own file', async () => {
  mockDetail = buildVetDocumentDetail([row('pdf-a', A), row('pdf-b', B, false), row('pdf-c', C)]);
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b', page: 3 }, 'g1')!);
  render(<VetDocumentDetailScreen />);
  await settle();
  // pdf-b is now first, and the file the screen was on (index 1) is pdf-c.
  mockDetail = buildVetDocumentDetail([row('pdf-b', B), row('pdf-c', C)]);
  await refocus();
  expect(opened()).toEqual(['file:///pdf-b.pdf#page=3']);
});

it('a mixed entry (a photo first, then a PDF) opens the PDF a line came from at its page', async () => {
  const photo: VetDocumentPageRow = { ...row('img-a', A), mime_type: 'image/jpeg', local_uri: 'file:///img-a.jpg' };
  mockDetail = buildVetDocumentDetail([photo, row('pdf-b', B)]);
  mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b', page: 2 }, 'g1')!);
  render(<VetDocumentDetailScreen />);
  await settle();
  expect(opened()).toEqual(['file:///pdf-b.pdf#page=2']);
});

// CUL-3076 — the screen names and sends the file on screen by its own facts. The entry's title,
// kind and date name it; the file's filename line, share filename, extension and type are its own.
describe('the file on screen names and sends itself', () => {
  const photo = (): VetDocumentPageRow => ({
    ...row('img-a', A),
    mime_type: 'image/jpeg',
    local_uri: 'file:///img-a.jpg',
    storage_path: 'nyx/img-a.jpg',
    source_filename: 'IMG_4471.jpg',
    // Untitled, so the share filename is built from the file's own name.
    title: null,
  });
  const untitledPdf = (id: string, at: string): VetDocumentPageRow => ({ ...row(id, at), title: null });

  beforeEach(() => {
    (stageForShare as jest.Mock).mockReset().mockImplementation((_uri: string, name: string) => `file:///share/${name}`);
    (Sharing.shareAsync as jest.Mock).mockReset();
  });

  async function send(label: string, getByText: (t: string) => unknown) {
    await act(async () => { fireEvent.press(getByText(label) as never); });
    await settle();
  }

  function shared(): { name: string; mimeType: string; UTI: string } {
    const staged = (stageForShare as jest.Mock).mock.calls;
    const opts = (Sharing.shareAsync as jest.Mock).mock.calls;
    expect(staged).toHaveLength(1);
    expect(opts).toHaveLength(1);
    return { name: staged[0][1], mimeType: opts[0][1].mimeType, UTI: opts[0][1].UTI };
  }

  it('a photo then a PDF: the PDF shows its own filename and goes out as a PDF', async () => {
    mockDetail = buildVetDocumentDetail([photo(), untitledPdf('pdf-b', B)]);
    mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b' }, 'g1')!);
    const { getByText, queryByText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('pdf-b.pdf')).toBeTruthy();
    expect(queryByText('IMG_4471.jpg')).toBeNull();
    await send('Send page 2 of 2', getByText);
    expect(shared()).toEqual({ name: 'pet-pdf-b-2026-11-30-p2.pdf', mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  });

  it('two PDFs: the second shows and goes out under its own name', async () => {
    mockDetail = buildVetDocumentDetail([untitledPdf('pdf-a', A), untitledPdf('pdf-b', B)]);
    mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b' }, 'g1')!);
    const { getByText, getByLabelText, queryByText } = render(<VetDocumentDetailScreen />);
    await settle();
    // Both files are listed by their own names (CUL-3075), and the second is the one on screen.
    expect(getByText('pdf-b.pdf')).toBeTruthy();
    expect(getByLabelText('PDF 2, pdf-b.pdf').props.accessibilityState).toEqual({ selected: true });
    expect(queryByText('pdf-a.pdf')).toBeTruthy();
    await send('Send page 2 of 2', getByText);
    expect(shared()).toEqual({ name: 'pet-pdf-b-2026-11-30-p2.pdf', mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  });

  it('a one-file entry is unchanged', async () => {
    mockDetail = buildVetDocumentDetail([untitledPdf('pdf-a', A)]);
    mockParams = { id: 'g1' };
    const { getByText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('pdf-a.pdf')).toBeTruthy();
    await send('Send this document', getByText);
    expect(shared()).toEqual({ name: 'pet-pdf-a-2026-11-30.pdf', mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
  });
});

// CUL-3075 — Files in this entry (mock round 4, PM ruling B). Every file of an entry opens from
// its document screen, and the hero, the viewer, Send and ⋯ Add page read the file on screen.
describe('Files in this entry', () => {
  // Ordered by page_index, and taken at a LOCAL 10:00 so "Taken Dec 1" holds in every zone the
  // non-UTC CI job runs (C-29).
  const TAKEN = new Date(2026, 11, 1, 10).toISOString();
  const photo = (id: string, index: number, cached = true): VetDocumentPageRow => ({
    ...row(id, TAKEN, cached),
    mime_type: 'image/jpeg',
    local_uri: cached ? `file:///${id}.jpg` : '',
    storage_path: `nyx/${id}.jpg`,
    source_filename: null,
    source: 'camera',
    page_index: index,
  });
  const pdfAt = (id: string, index: number, cached = true): VetDocumentPageRow => ({ ...row(id, A, cached), page_index: index });

  beforeEach(() => {
    mockPhotoViewer.mockClear();
    mockMoreMenu.mockClear();
    mockParams = { id: 'g1' };
  });

  function lastPhotoViewer() {
    const calls = mockPhotoViewer.mock.calls;
    return calls[calls.length - 1][0] as { visible: boolean; uris: (string | null)[]; initialIndex: number };
  }
  function addPageOffered(): boolean {
    const calls = mockMoreMenu.mock.calls;
    return typeof calls[calls.length - 1][0].onAddPage === 'function';
  }
  async function tap(label: string, getByLabelText: (t: string) => unknown) {
    await act(async () => { fireEvent.press(getByLabelText(label) as never); });
    await settle();
  }

  it('two PDFs: each row opens its own PDF, and Send follows the row', async () => {
    mockDetail = TWO_PDFS;
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('2 files in this entry')).toBeTruthy();
    expect(getByLabelText('PDF 1, pdf-a.pdf').props.accessibilityState).toEqual({ selected: true });

    await tap('PDF 2, pdf-b.pdf', getByLabelText);
    expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-b.pdf' }));
    expect(getByLabelText('PDF 2, pdf-b.pdf').props.accessibilityState).toEqual({ selected: true });
    expect(getByText('Send page 2 of 2')).toBeTruthy();

    mockPdfViewer.mockClear();
    await tap('PDF 1, pdf-a.pdf', getByLabelText);
    expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-a.pdf' }));
    expect(getByText('Send page 1 of 2')).toBeTruthy();
    // A PDF is never handed to the photo viewer, and a PDF on screen offers no Add page.
    expect(mockPhotoViewer.mock.calls.every(([p]) => !p.visible)).toBe(true);
    expect(addPageOffered()).toBe(false);
  });

  it('a photo cover then a PDF: the PDF row opens the PDF viewer, and the photo the photo viewer', async () => {
    mockDetail = buildVetDocumentDetail([photo('img-a', 0), pdfAt('pdf-b', 1)]);
    const { getByText, getByLabelText, queryByText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('2 files in this entry')).toBeTruthy();
    // It opens on the photo, drawn as a photo, with Add page offered.
    expect(queryByText('PDF', { exact: true })).toBeTruthy(); // the lone PDF's row label
    expect(addPageOffered()).toBe(true);

    await tap('PDF, pdf-b.pdf', getByLabelText);
    expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-b.pdf' }));
    expect(mockPhotoViewer.mock.calls.every(([p]) => !p.visible)).toBe(true);
    // The hero reads the PDF on screen: it opens as a PDF, not full screen as a photo.
    expect(getByLabelText('Open this PDF')).toBeTruthy();
    expect(getByText('Send page 2 of 2')).toBeTruthy();
    expect(addPageOffered()).toBe(false);

    await tap('Photo, Taken Dec 1', getByLabelText);
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({ visible: true, uris: ['file:///img-a.jpg'], initialIndex: 0 }));
    expect(getByLabelText('Open this document full screen')).toBeTruthy();
    expect(getByText('Send page 1 of 2')).toBeTruthy();
    expect(addPageOffered()).toBe(true);
  });

  it('four files: the photo viewer gets its own run only, and every PDF opens', async () => {
    mockDetail = buildVetDocumentDetail([photo('img-a', 0), photo('img-b', 1), pdfAt('pdf-c', 2), pdfAt('pdf-d', 3)]);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('3 files in this entry')).toBeTruthy();

    await tap('Photo · 2 pages, Taken Dec 1', getByLabelText);
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({
      visible: true, uris: ['file:///img-a.jpg', 'file:///img-b.jpg'], initialIndex: 0,
    }));
    // A swipe inside the run moves the screen's page, and Send follows it.
    await act(async () => { (lastPhotoViewer() as unknown as { onPageChange: (i: number) => void }).onPageChange(1); });
    await settle();
    expect(getByText('Send page 2 of 4')).toBeTruthy();

    await tap('PDF 1, pdf-c.pdf', getByLabelText);
    expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-c.pdf' }));
    expect(getByText('Send page 3 of 4')).toBeTruthy();
    await tap('PDF 2, pdf-d.pdf', getByLabelText);
    expect(lastViewer()).toEqual(expect.objectContaining({ visible: true, uri: 'file:///pdf-d.pdf' }));
    expect(getByText('Send page 4 of 4')).toBeTruthy();
    // The photo viewer was never handed a PDF.
    expect(mockPhotoViewer.mock.calls.every(([p]) => p.uris.every((u: string | null) => !String(u).endsWith('.pdf')))).toBe(true);
  });

  it('a photo run after a PDF: the viewer opens within the run, and Send counts the entry', async () => {
    // [PDF, photo, photo]: the run starts at entry index 1, so the viewer's index (within the
    // run) and the screen's (within the entry) differ by one.
    mockDetail = buildVetDocumentDetail([pdfAt('pdf-a', 0), photo('img-b', 1), photo('img-c', 2)]);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await tap('Photo · 2 pages, Taken Dec 1', getByLabelText);
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({
      visible: true, uris: ['file:///img-b.jpg', 'file:///img-c.jpg'], initialIndex: 0,
    }));
    expect(getByText('Send page 2 of 3')).toBeTruthy();
    await act(async () => { (lastPhotoViewer() as unknown as { onPageChange: (i: number) => void }).onPageChange(1); });
    await settle();
    expect(getByText('Send page 3 of 3')).toBeTruthy();
    // Closed and reopened from the hero on the run's second page: it opens on that page.
    await act(async () => { (lastPhotoViewer() as unknown as { onClose: () => void }).onClose(); });
    await act(async () => { fireEvent.press(getByLabelText('Open this document full screen')); });
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({ visible: true, initialIndex: 1 }));
  });

  it('landed offline on an uncached PDF 2, a tap on another file stays there and can send it', async () => {
    (stageForShare as jest.Mock).mockReset().mockImplementation((_uri: string, name: string) => `file:///share/${name}`);
    (Sharing.shareAsync as jest.Mock).mockReset();
    mockDetail = buildVetDocumentDetail([photo('img-a', 0), pdfAt('pdf-b', 1), pdfAt('pdf-c', 2, false)]);
    mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-c', page: 2 }, 'g1')!);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByText('Send page 3 of 3')).toBeTruthy();

    await tap('PDF 1, pdf-b.pdf', getByLabelText);
    expect(getByLabelText('PDF 1, pdf-b.pdf').props.accessibilityState).toEqual({ selected: true });
    expect(getByText('Send page 2 of 3')).toBeTruthy();

    await tap('Photo, Taken Dec 1', getByLabelText);
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({ visible: true, uris: ['file:///img-a.jpg'] }));
    expect(getByText('Send page 1 of 3')).toBeTruthy();

    // Back to PDF 1 and send it: the file on the phone goes out, not the one waiting on a signal.
    await tap('PDF 1, pdf-b.pdf', getByLabelText);
    await act(async () => { fireEvent.press(getByText('Send page 2 of 3')); });
    await settle();
    expect((stageForShare as jest.Mock).mock.calls).toEqual([['file:///pdf-b.pdf', 'pet-Bloodwork-2026-11-30-p2.pdf']]);
    // The spent request never opens PDF 2's viewer by itself.
    expect(opened().some((u) => u.includes('pdf-c'))).toBe(false);
  });

  it('landed offline on PDF 2, a tap on PDF 2 itself keeps the cited page for when it arrives', async () => {
    mockDetail = buildVetDocumentDetail([pdfAt('pdf-a', 0), pdfAt('pdf-b', 1, false)]);
    mockParams = paramsFrom(fileSourceHref({ source: 'file', document_id: 'pdf-b', page: 3 }, 'g1')!);
    const { getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await tap('PDF 2, Needs a connection to open this PDF', getByLabelText);
    expect(opened()).toEqual([]);
    // The signal returns: the copy is on the phone now, and the line's page opens.
    mockDetail = buildVetDocumentDetail([pdfAt('pdf-a', 0), pdfAt('pdf-b', 1)]);
    await refocus();
    expect(opened()).toEqual(['file:///pdf-b.pdf#page=3']);
  });

  it('a file with no copy and no signal says so on its row, and opens no blank viewer', async () => {
    mockDetail = buildVetDocumentDetail([row('pdf-a', A), row('pdf-b', B, false)]);
    const { getByLabelText, getByText } = render(<VetDocumentDetailScreen />);
    await settle();
    await tap('PDF 2, Needs a connection to open this PDF', getByLabelText);
    expect(mockPdfViewer.mock.calls.every(([p]) => !p.visible)).toBe(true);
    // The file is still put on screen, where its hero says the same.
    expect(getByText('Send page 2 of 2')).toBeTruthy();
  });

  it('a one-file entry is unchanged: no list, its filename under the title', async () => {
    mockDetail = ONE_PDF;
    const { getByText, queryByText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(queryByText(/files in this entry/)).toBeNull();
    expect(getByText('pdf-a.pdf')).toBeTruthy();
    expect(getByText('Send this document')).toBeTruthy();
  });

  it('a multi-page photo document is one file: no list, and its viewer pages every page', async () => {
    mockDetail = buildVetDocumentDetail([photo('img-a', 0), photo('img-b', 1)]);
    const { getByLabelText, queryByText, getByText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(queryByText(/files in this entry/)).toBeNull();
    expect(getByText('Send page 1 of 2')).toBeTruthy();
    await act(async () => { fireEvent.press(getByLabelText('Open this document full screen')); });
    expect(lastPhotoViewer()).toEqual(expect.objectContaining({ visible: true, uris: ['file:///img-a.jpg', 'file:///img-b.jpg'] }));
    expect(addPageOffered()).toBe(true);
  });
});

// CUL-3084 (PM rulings A then c): a page added to a photo joins that photo where it can, and is
// named apart from it where it cannot.
describe('Add another page on a photo beside a PDF', () => {
  const TAKEN = new Date(2026, 11, 1, 10).toISOString();
  const photo = (id: string, index: number, createdAt = TAKEN): VetDocumentPageRow => ({
    ...row(id, createdAt),
    mime_type: 'image/jpeg',
    local_uri: `file:///${id}.jpg`,
    storage_path: `nyx/${id}.jpg`,
    source_filename: null,
    source: 'camera',
    page_index: index,
  });
  const pdfAt = (id: string, index: number, createdAt = A): VetDocumentPageRow => ({ ...row(id, createdAt), page_index: index });

  // The rows the phone holds, read back in DETAIL_VET_DOCUMENT_QUERY's order
  // (page_index, created_at, id), the way the screen's next read returns them.
  let stored: VetDocumentPageRow[] = [];
  const byQueryOrder = (a: VetDocumentPageRow, b: VetDocumentPageRow) =>
    a.page_index - b.page_index || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  function hold(rows: VetDocumentPageRow[]) {
    stored = [...rows].sort(byQueryOrder);
    mockDetail = buildVetDocumentDetail(stored);
  }

  beforeEach(() => {
    mockMoreMenu.mockClear();
    mockParams = { id: 'g1' };
    mockPick.mockReset().mockResolvedValue([{ localUri: 'file:///shot.jpg', pickedMimeType: 'image/jpeg' }]);
    mockInsert.mockReset().mockImplementation(async (rows: VetDocumentPageRow[]) => {
      hold([...stored, ...rows.map((r) => ({ ...r, source: 'camera' }))]);
    });
  });

  async function addPage() {
    const calls = mockMoreMenu.mock.calls;
    const onAddPage = calls[calls.length - 1][0].onAddPage as () => Promise<void>;
    await act(async () => { await onAddPage(); });
    await settle();
  }

  it('a photo then a PDF: the page joins the photo, the PDF keeps its row, and the new page is on screen', async () => {
    hold([photo('img-a', 0), pdfAt('pdf-b', 1)]);
    const { getByText, getByLabelText, queryAllByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();

    // One insert, no existing row written: the new page takes the photo's own index.
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert.mock.calls[0][0]).toEqual([expect.objectContaining({ page_index: 0, document_group_id: 'g1' })]);
    expect(stored.map((r) => r.id)).toEqual(['img-a', mockInsert.mock.calls[0][0][0].id, 'pdf-b']);

    expect(getByText('2 files in this entry')).toBeTruthy();
    expect(getByLabelText('Photo · 2 pages, Taken Dec 1').props.accessibilityState).toEqual({ selected: true });
    expect(getByLabelText('PDF, pdf-b.pdf')).toBeTruthy();
    expect(queryAllByLabelText(/^Photo, /)).toHaveLength(0);
    // The page on screen is the new one: the photo's second page, the entry's second of three.
    expect(getByText('Send page 2 of 3')).toBeTruthy();
  });

  it('a photo then two PDFs: the page joins the photo, and the PDFs keep their numbers and order', async () => {
    hold([photo('img-a', 0), pdfAt('pdf-b', 1), pdfAt('pdf-c', 2, B)]);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    expect(getByText('3 files in this entry')).toBeTruthy();
    expect(getByLabelText('Photo · 2 pages, Taken Dec 1')).toBeTruthy();
    expect(getByLabelText('PDF 1, pdf-b.pdf')).toBeTruthy();
    expect(getByLabelText('PDF 2, pdf-c.pdf')).toBeTruthy();
    expect(stored.slice(2).map((r) => r.id)).toEqual(['pdf-b', 'pdf-c']);
  });

  it('a photo run of two pages then a PDF: the page joins after the run\'s last page', async () => {
    hold([photo('img-a', 0), photo('img-b', 1), pdfAt('pdf-c', 2)]);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    const added = mockInsert.mock.calls[0][0][0];
    expect(added.page_index).toBe(1);
    expect(stored.map((r) => r.id)).toEqual(['img-a', 'img-b', added.id, 'pdf-c']);
    expect(getByLabelText('Photo · 3 pages, Taken Dec 1')).toBeTruthy();
    expect(getByText('Send page 3 of 4')).toBeTruthy();
  });

  it('a photo at the entry\'s end: the page takes the next free index, as it always has', async () => {
    hold([pdfAt('pdf-a', 0), photo('img-b', 1)]);
    const { getByText, getByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await act(async () => { fireEvent.press(getByLabelText('Photo, Taken Dec 1')); });
    await settle();
    await addPage();
    expect(mockInsert.mock.calls[0][0]).toEqual([expect.objectContaining({ page_index: 2 })]);
    expect(getByLabelText('Photo · 2 pages, Taken Dec 1')).toBeTruthy();
    expect(getByText('Send page 3 of 3')).toBeTruthy();
  });

  it('a PDF sharing the photo\'s index (every PDF is saved at 0): the page goes last, named apart', async () => {
    // A tie would sort the new page after the PDF (it was added later), so it goes to the end, and
    // the two photo rows are numbered so they never read the same.
    hold([photo('img-a', 0, A), pdfAt('pdf-b', 0, B)]);
    const { getByText, getByLabelText, queryAllByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    const added = mockInsert.mock.calls[0][0][0];
    expect(added.page_index).toBe(1);
    expect(stored.map((r) => r.id)).toEqual(['img-a', 'pdf-b', added.id]);
    expect(getByText('3 files in this entry')).toBeTruthy();
    expect(getByLabelText(/^Photo 1, /)).toBeTruthy();
    expect(getByLabelText('PDF, pdf-b.pdf')).toBeTruthy();
    expect(getByLabelText(/^Photo 2, /).props.accessibilityState).toEqual({ selected: true });
    expect(queryAllByLabelText(/^Photo, /)).toHaveLength(0);
    expect(getByText('Send page 3 of 3')).toBeTruthy();
  });

  it('an entry an earlier build split (photo, PDF, photo): nothing moves, and every row reads apart', async () => {
    hold([photo('img-a', 0, A), pdfAt('pdf-b', 0, B), photo('img-c', 1, C)]);
    const { getByLabelText, queryAllByLabelText } = render(<VetDocumentDetailScreen />);
    await settle();
    expect(getByLabelText(/^Photo 1, /)).toBeTruthy();
    expect(getByLabelText(/^Photo 2, /)).toBeTruthy();
    await addPage();
    // The tie sends the page last, where it joins the trailing photo under that photo's number.
    const added = mockInsert.mock.calls[0][0][0];
    expect(stored.map((r) => r.id)).toEqual(['img-a', 'pdf-b', 'img-c', added.id]);
    expect(getByLabelText(/^Photo 1, /)).toBeTruthy();
    expect(getByLabelText(/^Photo 2 · 2 pages, /).props.accessibilityState).toEqual({ selected: true });
    expect(queryAllByLabelText(/^Photo, /)).toHaveLength(0);
  });

  it('a clock behind the photo\'s own stamp still files the joined page after it', async () => {
    // The photo was stamped an hour in this phone's future (another phone's clock, or a skew).
    const ahead = new Date(Date.now() + 3600_000).toISOString();
    hold([photo('img-a', 0, ahead), pdfAt('pdf-b', 1)]);
    render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    const added = mockInsert.mock.calls[0][0][0];
    expect(new Date(added.created_at).getTime()).toBeGreaterThan(new Date(ahead).getTime());
    expect(stored.map((r) => r.id)).toEqual(['img-a', added.id, 'pdf-b']);
  });

  // CUL-3095: the visit summary and the visit's file list read pages by their visit link, so a
  // page added to a linked entry must carry it, or it is in the entry and missing from the visit.
  it('a page added to an entry linked to a visit carries that visit link', async () => {
    hold([{ ...photo('img-a', 0), vet_visit_id: 'visit-1' }, { ...pdfAt('pdf-b', 1), vet_visit_id: 'visit-1' }]);
    render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    expect(mockInsert.mock.calls[0][0]).toEqual([expect.objectContaining({ vet_visit_id: 'visit-1', document_group_id: 'g1' })]);
  });

  it('a page added to an unlinked entry stays unlinked', async () => {
    hold([photo('img-a', 0)]);
    render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    expect(mockInsert.mock.calls[0][0]).toEqual([expect.objectContaining({ vet_visit_id: null })]);
  });

  it('a photo-only entry is unchanged: the page appends and the document stays one file', async () => {
    hold([photo('img-a', 0)]);
    const { getByText, queryByText } = render(<VetDocumentDetailScreen />);
    await settle();
    await addPage();
    expect(mockInsert.mock.calls[0][0]).toEqual([expect.objectContaining({ page_index: 1 })]);
    expect(queryByText(/files in this entry/)).toBeNull();
    expect(getByText('Send page 2 of 2')).toBeTruthy();
  });
});
