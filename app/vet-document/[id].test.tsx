// The document screen opens the file a visit summary line came from (CUL-3072).
//
// An entry can hold two PDFs. A line read from the second one names that file and a page of it;
// before this, the route carried only the page, and the screen opened the entry's FIRST PDF at
// that number. These drive the real route string from `fileSourceHref` into the real screen.

import { act, render } from '@testing-library/react-native';

let mockParams: Record<string, string> = {};
const mockPdfViewer = jest.fn();
let mockDetail: unknown = null;

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true },
    useLocalSearchParams: () => mockParams,
    // Focus once on mount: the screen reads its document on focus.
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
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
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), storage: { from: jest.fn() } } }));

import VetDocumentDetailScreen from './[id]';
import { buildVetDocumentDetail, type VetDocumentPageRow } from '../../lib/vetDocumentDetail';
import { fileSourceHref } from '../../lib/visitSummary';

function row(id: string, createdAt: string): VetDocumentPageRow {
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
    local_uri: `file:///${id}.pdf`,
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
