// The visit summary's place on the visit page (CUL-3026). Acceptance 7: with the flag off nothing
// renders and no request is made, over a fixture that WOULD answer if called (C-41). Then the
// row's states and the permission order (§7.1), and build rule 8.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockFlag = true;
let mockOnline = true;
const mockInvoke = jest.fn();
const mockGetAll = jest.fn();
const mockDoorState = jest.fn();
const mockReadOwn = jest.fn();
const mockGrant = jest.fn();
let mockFocus: (() => void) | null = null;

jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => (key === 'visit_summary' ? mockFlag : false) }));
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => mockOnline }));
jest.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllAsync: (...a: unknown[]) => mockGetAll(...a) }) }));
// The focus callback is kept, so a test can return to the page (C4's Update request).
jest.mock('expo-router', () => ({ useFocusEffect: (cb: () => void) => { mockFocus = cb; } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../store/aiConsentStore', () => ({ consentDoorState: (...a: unknown[]) => mockDoorState(...a) }));
jest.mock('../../lib/visitSummaryConsent', () => ({
  readVisitSummaryConsent: (...a: unknown[]) => mockReadOwn(...a),
  grantVisitSummaryConsent: (...a: unknown[]) => mockGrant(...a),
}));

import { VisitSummarySlot } from './VisitSummarySlot';
import { summaryFixture } from './fixtures.testutil';
import { useAuthStore } from '../../store/authStore';
import { useAiConsentStore } from '../../store/aiConsentState';
import { useVisitSummaryStore, WRITE_MARK_MS } from '../../store/visitSummaryStore';
import { clearVisitSummaryHandoffs, requestUpdate } from '../../lib/visitSummaryHandoff';

const photoRow = { id: 'd1', document_group_id: 'g1', title: 'Nyx - Invoice', kind: 'invoice', document_date: null, mime_type: 'image/jpeg', synced: 1, pet_id: 'nyx' };

function slot(over: Partial<Parameters<typeof VisitSummarySlot>[0]> = {}) {
  const props = {
    visitId: 'visit-1',
    petId: 'nyx',
    petName: 'Nyx',
    notes: 'Treat left ear. Call if she is still coughing.',
    questions: { total: 2, asked: 2 },
    dateShort: 'Sep 16',
    titleOfDocument: (d: { title: string | null }) => d.title ?? 'Document',
    onOpenSummary: jest.fn(),
    onOpenQuote: jest.fn(),
    onOpenSettings: jest.fn(),
    ...over,
  };
  return { props, ...render(<VisitSummarySlot {...props} />) };
}

beforeEach(() => {
  mockFlag = true;
  mockOnline = true;
  mockInvoke.mockReset();
  mockGetAll.mockReset();
  mockDoorState.mockReset();
  mockReadOwn.mockReset();
  mockGrant.mockReset();
  mockGetAll.mockResolvedValue([photoRow]);
  // A fixture that WOULD answer: a stored summary is there to leak if the gate let it.
  mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture() }, error: null });
  useAuthStore.setState({ user: { id: 'u1' } } as never);
  useAiConsentStore.getState().reset();
  useVisitSummaryStore.getState().reset();
  clearVisitSummaryHandoffs();
  mockFocus = null;
});

describe('acceptance 7: the flag off', () => {
  it('renders nothing, makes no request and reads no file', async () => {
    mockFlag = false;
    const { toJSON } = slot();
    await act(async () => { await Promise.resolve(); });
    expect(toJSON()).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockGetAll).not.toHaveBeenCalled();
  });

  it('the same fixture with the flag on does answer (the absence above proves the gate)', async () => {
    const { findByTestId } = slot();
    expect(await findByTestId('summary-card')).toBeTruthy();
    expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', { body: { action: 'read', visit_id: 'visit-1' } });
  });
});

describe('the visit page\'s states (§4.5)', () => {
  it('E1: a visit with nothing to read shows nothing and asks for nothing', async () => {
    mockGetAll.mockResolvedValue([]);
    const { toJSON } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    await act(async () => { await Promise.resolve(); });
    expect(toJSON()).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('A1: no stored summary shows the row, counting what the sheet will offer', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    const { findByTestId } = slot();
    const row = await findByTestId('summarize-row');
    expect(row.props.accessibilityLabel).toBe('Summarize this visit. Your notes, 2 questions and 1 file');
  });

  it('build rule 8: a failed read keeps the card\'s place with Try again, never the row', async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { message: '500' } });
    const { findByTestId, queryByTestId } = slot();
    const retry = await findByTestId('summary-card-retry');
    expect(queryByTestId('summarize-row')).toBeNull();
    mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: summaryFixture() }, error: null });
    fireEvent.press(retry);
    expect(await findByTestId('summary-card')).toBeTruthy();
  });

  it('E5 offline: the row stays as text, and nothing is requested', async () => {
    mockOnline = false;
    const { findByTestId } = slot();
    expect(await findByTestId('summarize-row-offline')).toBeTruthy();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('E6 AI reads off: a recorded no shows the off row with Settings', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    useAiConsentStore.getState().setRow('u1', { granted: false, copyVersion: 'x', source: 'settings', decidedAt: '2026-12-01T00:00:00Z' });
    const { findByTestId, props } = slot();
    fireEvent.press(await findByTestId('summarize-row-settings'));
    expect(props.onOpenSettings).toHaveBeenCalled();
  });

  it.each([['cap', 'summarize-row-cap'], ['not_entitled', 'summarize-row-not_entitled']] as const)(
    'E7, E8: a %s refusal held for this visit shows on its row',
    async (kind, testID) => {
      mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
      useVisitSummaryStore.getState().hold('u1', 'visit-1', kind);
      const { findByTestId } = slot();
      expect(await findByTestId(testID)).toBeTruthy();
    },
  );
});

describe('what the sheet could send decides the row (pm-feature-review)', () => {
  it('a visit whose only file is a PDF offers the row: PDFs are read since CUL-3029, checked when the sheet opens', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    mockGetAll.mockResolvedValue([{ ...photoRow, mime_type: 'application/pdf' }]);
    const { findByTestId } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    expect((await findByTestId('summarize-row')).props.accessibilityLabel).toBe('Summarize this visit. Your 1 file');
  });

  it('a PDF beside notes is counted on the row', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    mockGetAll.mockResolvedValue([{ ...photoRow, mime_type: 'application/pdf' }]);
    const { findByTestId } = slot({ questions: { total: 0, asked: 0 } });
    expect((await findByTestId('summarize-row')).props.accessibilityLabel).toBe('Summarize this visit. Your notes and 1 file');
  });

  it('a visit whose only file is another kind of file still offers nothing to tick, so no row', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    mockGetAll.mockResolvedValue([{ ...photoRow, mime_type: 'image/heic' }]);
    const { toJSON } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(toJSON()).toBeNull();
  });
});

describe('a stored summary never vanishes while its file syncs (both reviewers, pass 2: N1)', () => {
  it('photo-only visit, the photo unsynced on this phone, a stored summary: the card is drawn', async () => {
    mockGetAll.mockResolvedValue([{ ...photoRow, synced: 0 }]);
    const { findByTestId } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    expect(await findByTestId('summary-card')).toBeTruthy();
  });

  it('the phone\'s file read fails: the stored summary is still read and drawn', async () => {
    mockGetAll.mockRejectedValue(new Error('sqlite'));
    const { findByTestId } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    expect(await findByTestId('summary-card')).toBeTruthy();
  });

  it('no summary and nothing sendable (the photo still uploading): no row', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    mockGetAll.mockResolvedValue([{ ...photoRow, synced: 0 }]);
    const { queryByTestId } = slot({ notes: null, questions: { total: 0, asked: 0 } });
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(queryByTestId('summarize-row')).toBeNull();
    expect(queryByTestId('visit-summary-slot')).toBeNull();
  });
});

describe('the two permissions, in order (§7.1)', () => {
  beforeEach(() => mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null }));

  it('never asked the shipped permission: the row points at Settings, no sheet, nothing written', async () => {
    mockDoorState.mockResolvedValue('ask');
    const { findByTestId, queryByTestId } = slot();
    fireEvent.press(await findByTestId('summarize-row'));
    expect(await findByTestId('summarize-row-not_asked')).toBeTruthy();
    expect(mockReadOwn).not.toHaveBeenCalled();
    expect(queryByTestId('visit-summary-permission')).toBeNull();
  });

  it('a failed read of either permission says so; it never asks and never proceeds', async () => {
    mockDoorState.mockResolvedValue('unreadable');
    const { findByTestId, findByText } = slot();
    fireEvent.press(await findByTestId('summarize-row'));
    expect(await findByText("Couldn't check your AI setting. Try again.")).toBeTruthy();
    expect(mockReadOwn).not.toHaveBeenCalled();
  });

  it('B1 first use: Allow saves the yes, then the sheet opens; Summarize hands the send set to the host', async () => {
    mockDoorState.mockResolvedValue('proceed');
    mockReadOwn.mockResolvedValue('ask');
    mockGrant.mockResolvedValue('saved');
    const { findByTestId, getByTestId, props } = slot();
    fireEvent.press(await findByTestId('summarize-row'));
    fireEvent.press(await findByTestId('visit-summary-allow'));
    await waitFor(() => expect(mockGrant).toHaveBeenCalledWith('u1'));
    expect(await findByTestId('summarize-sheet')).toBeTruthy();
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(props.onOpenSummary).toHaveBeenCalledWith({
      mode: 'write',
      send: { notes: true, questions: true, document_ids: ['d1'], fileTitles: ['Nyx - Invoice'], leftOut: { notes: false, questions: false, document_ids: [] } },
    });
  });

  it('a failed Allow keeps the permission sheet up and says so', async () => {
    mockDoorState.mockResolvedValue('proceed');
    mockReadOwn.mockResolvedValue('ask');
    mockGrant.mockResolvedValue('error');
    const { findByTestId, findByText, queryByTestId } = slot();
    fireEvent.press(await findByTestId('summarize-row'));
    fireEvent.press(await findByTestId('visit-summary-allow'));
    expect(await findByText("That didn't save. Check your connection and try again.")).toBeTruthy();
    expect(queryByTestId('summarize-sheet')).toBeNull();
  });

  it('both yes: straight to the sheet', async () => {
    mockDoorState.mockResolvedValue('proceed');
    mockReadOwn.mockResolvedValue('granted');
    const { findByTestId } = slot();
    fireEvent.press(await findByTestId('summarize-row'));
    expect(await findByTestId('summarize-sheet')).toBeTruthy();
  });
});

describe('the card on the page', () => {
  it('the quote opens the notes at its words through the host', async () => {
    const { findByTestId, props } = slot();
    fireEvent.press(await findByTestId('summary-card-quote'));
    expect(props.onOpenQuote).toHaveBeenCalledWith(expect.objectContaining({
      heading: 'When to call',
      pointer: expect.objectContaining({ source: 'notes' }),
    }));
  });
});

describe('updating (CUL-3027; §4.3, A3, A4, B4)', () => {
  const labRow = { id: 'd2', document_group_id: 'g2', title: 'Nyx - Lab results', kind: 'lab', document_date: null, mime_type: 'image/jpeg', synced: 1, pet_id: 'nyx' };
  const invoiceLeftOut = { notes: 'read' as const, questions: 'read' as const, read: [], left_out: ['d1'] };

  beforeEach(() => {
    mockDoorState.mockResolvedValue('proceed');
    mockReadOwn.mockResolvedValue('granted');
    mockGetAll.mockResolvedValue([photoRow, labRow]);
  });

  it('A3: the server says a file was added: one line names it, and Update opens the Update sheet with last time\'s ticks', async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: true, summary: summaryFixture({ stale: { kind: 'file', title: 'Nyx - Lab results' }, previous: invoiceLeftOut }) },
      error: null,
    });
    const { findByTestId, getByTestId, getByText, props } = slot();
    expect((await findByTestId('summary-card-stale')).props.children)
      .toBe('Nyx - Lab results was added after this was written. The summary here is the earlier one.');
    fireEvent.press(getByTestId('summary-card-update'));
    expect(await findByTestId('summarize-sheet')).toBeTruthy();
    expect(getByText('Update Sep 16')).toBeTruthy();
    // The invoice was left out last time: it stays out, and says so.
    expect(getByTestId('tick-file:g1').props.accessibilityLabel).toBe('Nyx - Invoice, Photo · 1 page · left out last time, not ticked');
    // The lab results are new: marked and ticked.
    expect(getByTestId('tick-file:g2').props.accessibilityLabel).toBe('Nyx - Lab results, New, Photo · 1 page, ticked');
    expect(getByTestId('tick-notes').props.accessibilityState.checked).toBe(true);
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(props.onOpenSummary).toHaveBeenCalledWith({
      mode: 'write',
      update: true,
      send: { notes: true, questions: true, document_ids: ['d2'], fileTitles: ['Nyx - Lab results'], leftOut: { notes: false, questions: false, document_ids: ['d1'] } },
    });
  });

  it('A4: notes edited since: the notes line, and the earlier one stays readable', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture({ stale: { kind: 'notes' } }) }, error: null });
    const { findByTestId, getByTestId, props } = slot();
    expect((await findByTestId('summary-card-stale')).props.children)
      .toBe('Your notes changed after this was written. The summary here is the earlier one.');
    fireEvent.press(getByTestId('summary-card-read'));
    expect(props.onOpenSummary).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('a current summary draws no stale line and no Update on the card', async () => {
    const { findByTestId, queryByTestId } = slot();
    expect(await findByTestId('summary-card')).toBeTruthy();
    expect(queryByTestId('summary-card-stale')).toBeNull();
    expect(queryByTestId('summary-card-update')).toBeNull();
  });

  it('C4: the summary\'s foot asked for an update: the next focus opens the Update sheet once, through the same checks', async () => {
    const { findByTestId, getByText, getByTestId, queryByTestId } = slot();
    expect(await findByTestId('summary-card')).toBeTruthy();
    requestUpdate('visit-1', invoiceLeftOut);
    await act(async () => { mockFocus?.(); });
    await act(async () => { mockFocus?.(); });
    expect(await findByTestId('summarize-sheet')).toBeTruthy();
    expect(mockDoorState).toHaveBeenCalledTimes(1);
    expect(getByText('Update Sep 16')).toBeTruthy();
    expect(getByTestId('tick-file:g1').props.accessibilityState.checked).toBe(false);
    fireEvent.press(getByTestId('summarize-sheet-cancel'));
    expect(queryByTestId('summarize-sheet')).toBeNull();
  });

  it('an update with AI reading since turned off never opens the sheet', async () => {
    mockDoorState.mockResolvedValue('declined');
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture({ stale: { kind: 'notes' } }) }, error: null });
    const { findByTestId, queryByTestId } = slot();
    fireEvent.press(await findByTestId('summary-card-update'));
    await waitFor(() => expect(mockDoorState).toHaveBeenCalled());
    expect(queryByTestId('summarize-sheet')).toBeNull();
  });
});

describe('a summary still being written on this phone (CUL-3051)', () => {
  beforeEach(() => {
    mockDoorState.mockResolvedValue('proceed');
    mockReadOwn.mockResolvedValue('granted');
  });

  it('backing out mid write: the page reads "being written", offers no door, then reads as today when it lands', async () => {
    const t = useVisitSummaryStore.getState().beginWrite('u1', 'visit-1');
    // The page's re-read beats the write's commit: the server still says there is none.
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    const { findByTestId, getByText, queryByTestId, UNSAFE_queryAllByProps } = slot();
    expect(await findByTestId('summarize-row-writing')).toBeTruthy();
    expect(getByText('The summary is being written')).toBeTruthy();
    expect(queryByTestId('summarize-row')).toBeNull();
    expect(UNSAFE_queryAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);

    // The write lands: the page reads again, without waiting for a focus.
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture() }, error: null });
    const reads = mockInvoke.mock.calls.length;
    await act(async () => { useVisitSummaryStore.getState().endWrite(t); });
    expect(await findByTestId('summary-card')).toBeTruthy();
    expect(mockInvoke.mock.calls.length).toBe(reads + 1);
    expect(queryByTestId('summarize-row-writing')).toBeNull();
  });

  it('a write that fails: the row comes back as it was, and a cap the screen held shows', async () => {
    const t1 = useVisitSummaryStore.getState().beginWrite('u1', 'visit-1');
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    const { findByTestId } = slot();
    expect(await findByTestId('summarize-row-writing')).toBeTruthy();
    await act(async () => { useVisitSummaryStore.getState().endWrite(t1); });
    expect(await findByTestId('summarize-row')).toBeTruthy();

    let t2 = '';
    await act(async () => { t2 = useVisitSummaryStore.getState().beginWrite('u1', 'visit-1'); });
    expect(await findByTestId('summarize-row-writing')).toBeTruthy();
    await act(async () => {
      useVisitSummaryStore.getState().hold('u1', 'visit-1', 'cap');
      useVisitSummaryStore.getState().endWrite(t2);
    });
    expect(await findByTestId('summarize-row-cap')).toBeTruthy();
  });

  it('another visit\'s write, or another account\'s, leaves this row a door', async () => {
    useVisitSummaryStore.getState().beginWrite('u1', 'visit-2');
    useVisitSummaryStore.getState().beginWrite('u2', 'visit-1');
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
    const { findByTestId } = slot();
    expect(await findByTestId('summarize-row')).toBeTruthy();
  });

  it('an update in flight: the card keeps the earlier summary and offers no second Update', async () => {
    const t = useVisitSummaryStore.getState().beginWrite('u1', 'visit-1');
    mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture({ stale: { kind: 'notes' } }) }, error: null });
    const { findByTestId, queryByTestId } = slot();
    expect(await findByTestId('summary-card')).toBeTruthy();
    expect(queryByTestId('summary-card-update')).toBeNull();
    await act(async () => { useVisitSummaryStore.getState().endWrite(t); });
    expect(await findByTestId('summary-card-update')).toBeTruthy();
  });

  it('C4\'s one-shot Update asked while a write is in flight is dropped, never a second write', async () => {
    const { findByTestId, queryByTestId } = slot();
    expect(await findByTestId('summary-card')).toBeTruthy();
    await act(async () => { useVisitSummaryStore.getState().beginWrite('u1', 'visit-1'); });
    requestUpdate('visit-1', undefined);
    await act(async () => { mockFocus?.(); });
    await act(async () => { mockFocus?.(); });
    expect(mockDoorState).not.toHaveBeenCalled();
    expect(queryByTestId('summarize-sheet')).toBeNull();
  });

  it('a write that never settles lapses: the page reads again and offers the row (no stuck row)', async () => {
    jest.useFakeTimers();
    try {
      useVisitSummaryStore.getState().beginWrite('u1', 'visit-1');
      mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
      const { findByTestId } = slot();
      expect(await findByTestId('summarize-row-writing')).toBeTruthy();
      const reads = mockInvoke.mock.calls.length;
      // Not at the mark itself: the slot waits a little past it, never before.
      await act(async () => { jest.advanceTimersByTime(WRITE_MARK_MS - 1); });
      expect(await findByTestId('summarize-row-writing')).toBeTruthy();
      await act(async () => { jest.advanceTimersByTime(1000); });
      expect(await findByTestId('summarize-row')).toBeTruthy();
      expect(mockInvoke.mock.calls.length).toBe(reads + 1);
    } finally {
      jest.useRealTimers();
    }
  });
});
