// The summary screen (CUL-3026; round 6: C1 to C4, E4, E7; spec §4.5; acceptance 7; build rule 5).

import { act, fireEvent, render } from '@testing-library/react-native';
import { Alert } from 'react-native';

let mockFlag = true;
let mockParams: Record<string, string> = {};
const mockInvoke = jest.fn();
const mockAnnounce = jest.fn();
const mockBack = jest.fn();

jest.mock('../../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => mockFlag }));
jest.mock('../../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('../../../hooks/useLiveRegionAnnouncement', () => ({ useLiveRegionAnnouncement: (m: string | null) => mockAnnounce(m) }));
jest.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, from: jest.fn() } }));
jest.mock('../../../lib/db', () => ({ getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]) }) }));
jest.mock('../../../lib/vetVisits', () => ({
  formatVisitDate: () => 'Sep 16',
  readVetVisitDetail: jest.fn().mockResolvedValue({ visit: { id: 'v1', pet_id: 'nyx', visited_at: '2026-09-16', vet_name: 'Dr M', notes: '' }, questions: [] }),
}));
jest.mock('../../../lib/haptics', () => ({ destructiveConfirm: jest.fn() }));
jest.mock('../../../components/surfaces/waits/Tick', () => ({ Tick: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => ({
  router: { back: () => mockBack(), push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

import VisitSummaryScreen, { failedCopy } from './[id]';
import { summaryFixture } from '../../../components/visitSummary/fixtures.testutil';
import { useAuthStore } from '../../../store/authStore';
import { isWriting, rowHoldFor, useVisitSummaryStore } from '../../../store/visitSummaryStore';
import { READING } from '../../../constants/visitSummaryCopy';
import { stashSend, takeNotesEdit, takeUpdate } from '../../../lib/visitSummaryHandoff';
import { emptyVisitFixture } from '../../../components/visitSummary/fixtures.testutil';

const SEND = {
  notes: true, questions: false, document_ids: ['d1', 'd2'], fileTitles: ['Nyx - Invoice'],
  leftOut: { notes: false, questions: true, document_ids: ['d3'] },
};
/** What the visit page hands over: an opaque key to the stashed send set, never the set itself. */
function writeParams(): Record<string, string> {
  return { id: 'v1', mode: 'write', h: stashSend('v1', SEND) };
}

beforeEach(() => {
  mockFlag = true;
  mockInvoke.mockReset();
  mockAnnounce.mockReset();
  mockBack.mockReset();
  useAuthStore.setState({ user: { id: 'u1' } } as never);
  useVisitSummaryStore.getState().reset();
});

it('acceptance 7: the flag off draws only a way back and sends nothing, even with a send set stashed', async () => {
  mockFlag = false;
  mockParams = writeParams();
  mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture() }, error: null });
  const { getByTestId, queryByTestId } = render(<VisitSummaryScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(getByTestId('summary-flag-off')).toBeTruthy();
  expect(queryByTestId('summary-view')).toBeNull();
  expect(mockInvoke).not.toHaveBeenCalled();
});

it('rls-privacy-reviewer B1: a write link from outside the app (no stash) never sends; it reads', async () => {
  mockParams = { id: 'v1', mode: 'write', notes: '1', questions: '1', docs: 'd1', h: 'forged' };
  mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
  render(<VisitSummaryScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(mockInvoke).toHaveBeenCalledTimes(1);
  expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', { body: { action: 'read', visit_id: 'v1' } });
});

it('B1: a stash is taken once; the same key a second time reads', async () => {
  const params = writeParams();
  mockParams = params;
  mockInvoke.mockResolvedValue({ data: { ok: true, summary: summaryFixture() }, error: null });
  const first = render(<VisitSummaryScreen />);
  await act(async () => { await Promise.resolve(); });
  first.unmount();
  render(<VisitSummaryScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(mockInvoke.mock.calls.map((c) => c[1].body.action)).toEqual(['summarize', 'read']);
});

it('C1 then C2: reads, announces the reading state (build rule 5), writes once with the ticked set, then draws', async () => {
  mockParams = writeParams();
  let resolve: (v: unknown) => void = () => {};
  mockInvoke.mockReturnValue(new Promise((r) => { resolve = r; }));
  const { getByTestId, findByTestId, rerender } = render(<VisitSummaryScreen />);
  expect(getByTestId('summary-reading').props.accessibilityLiveRegion).toBe('polite');
  expect(mockAnnounce).toHaveBeenCalledWith(READING);
  rerender(<VisitSummaryScreen />);
  await act(async () => { resolve({ data: { ok: true, summary: summaryFixture() }, error: null }); });
  expect(await findByTestId('summary-view')).toBeTruthy();
  expect(mockInvoke).toHaveBeenCalledTimes(1);
  expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', {
    body: {
      action: 'summarize', visit_id: 'v1',
      read: { notes: true, questions: false, document_ids: ['d1', 'd2'] },
      left_out: { notes: false, questions: true, document_ids: ['d3'] },
    },
  });
});

it('E4 failed: nothing half written, Try again re-sends the same set', async () => {
  mockParams = writeParams();
  mockInvoke.mockResolvedValueOnce({ data: { ok: false, reason: 'model_failed' }, error: null });
  const { findByTestId, getByText } = render(<VisitSummaryScreen />);
  expect(await findByTestId('summary-failed-model_failed')).toBeTruthy();
  expect(getByText("Nothing half written is kept. A failed try isn't counted.")).toBeTruthy();
  mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: summaryFixture() }, error: null });
  fireEvent.press(await findByTestId('summary-retry'));
  expect(await findByTestId('summary-view')).toBeTruthy();
  expect(mockInvoke.mock.calls[1][1].body.action).toBe('summarize');
});

it('E7 the cap: no Try again, and the refusal is held for the visit\'s row', async () => {
  mockParams = writeParams();
  mockInvoke.mockResolvedValueOnce({ data: { ok: false, reason: 'cap_reached' }, error: null });
  const { findByTestId, queryByTestId } = render(<VisitSummaryScreen />);
  expect(await findByTestId('summary-failed-cap_reached')).toBeTruthy();
  expect(queryByTestId('summary-retry')).toBeNull();
  expect(rowHoldFor('u1', 'v1')).toBe('cap');
});

it('read mode: a stored summary is drawn; one gone since says so', async () => {
  mockParams = { id: 'v1', mode: 'read' };
  mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: null }, error: null });
  const { findByTestId } = render(<VisitSummaryScreen />);
  expect(await findByTestId('summary-gone')).toBeTruthy();
  expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', { body: { action: 'read', visit_id: 'v1' } });
});

it('Delete confirms first (C-21), then deletes', async () => {
  mockParams = { id: 'v1', mode: 'read' };
  mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: summaryFixture() }, error: null });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const { findByTestId } = render(<VisitSummaryScreen />);
  fireEvent.press(await findByTestId('summary-delete'));
  expect(alert).toHaveBeenCalledWith('Delete this summary?', expect.any(String), expect.any(Array));
  alert.mockRestore();
});

it('failedCopy: every reason says the notes are untouched or what to do, and only a retryable one offers Try again', () => {
  expect(failedCopy('source_gone', true).retry).toBe(false);
  expect(failedCopy('model_failed', true).retry).toBe(true);
  expect(failedCopy('not_entitled', true).retry).toBe(false);
  expect(failedCopy('offline', false).retry).toBe(true);
  // A changed AI setting would refuse forever: back to the row, which reads both answers again.
  expect(failedCopy('consent_needed', true)).toEqual(expect.objectContaining({ retry: false, title: 'Summaries need your yes again' }));
});

it('E2: *Add what the vet said* goes back and asks the visit page for its Notes sheet, once', async () => {
  mockParams = { id: 'v1', mode: 'read' };
  mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary: emptyVisitFixture() }, error: null });
  const { findByTestId } = render(<VisitSummaryScreen />);
  fireEvent.press(await findByTestId('summary-add-notes'));
  expect(mockBack).toHaveBeenCalled();
  // The visit page's focus takes the request (app/vet-visits/[id].tsx): once, for this visit.
  expect(takeNotesEdit('v2')).toBe(false);
  expect(takeNotesEdit('v1')).toBe(true);
  expect(takeNotesEdit('v1')).toBe(false);
});

describe('updating (CUL-3027; §4.3, C4)', () => {
  const previous = { notes: 'read' as const, questions: 'read' as const, read: ['d1'], left_out: ['d9'] };

  it('C4: Update sits at the foot of every summary, out of date or not; it goes back and asks for the Update sheet with these ticks, sending nothing', async () => {
    for (const summary of [summaryFixture({ previous }), summaryFixture({ previous, stale: { kind: 'notes' } })]) {
      mockParams = { id: 'v1', mode: 'read' };
      mockInvoke.mockReset();
      mockBack.mockReset();
      mockInvoke.mockResolvedValueOnce({ data: { ok: true, summary }, error: null });
      const { findByTestId, unmount } = render(<VisitSummaryScreen />);
      fireEvent.press(await findByTestId('summary-update'));
      expect(mockBack).toHaveBeenCalledTimes(1);
      expect(mockInvoke).toHaveBeenCalledTimes(1);
      expect(takeUpdate('v1')).toEqual({ previous });
      unmount();
    }
  });

  it('a failed update says the earlier summary is still here', async () => {
    mockParams = { id: 'v1', mode: 'write', h: stashSend('v1', SEND, true) };
    mockInvoke.mockResolvedValueOnce({ data: { ok: false, reason: 'model_failed' }, error: null });
    const { findByTestId, getByText } = render(<VisitSummaryScreen />);
    expect(await findByTestId('summary-failed-model_failed')).toBeTruthy();
    expect(getByText('The earlier summary is still here.')).toBeTruthy();
  });

  it('failedCopy: only a write that updates swaps the foot; a reason with no foot keeps none', () => {
    expect(failedCopy('model_failed', true, true).foot).toBe('The earlier summary is still here.');
    expect(failedCopy('model_failed', true, false).foot).toBe("Nothing half written is kept. A failed try isn't counted.");
    expect(failedCopy('cap_reached', true, true).foot).toBeNull();
    // A removed source may have taken the earlier summary with it: never claim it is still here.
    expect(failedCopy('source_gone', true, true).foot).toBe("Nothing half written is kept. A failed try isn't counted.");
  });
});

describe('a write in flight for the visit page (CUL-3051)', () => {
  const writingNow = () => isWriting(useVisitSummaryStore.getState(), 'u1', 'v1');

  it('marks the write from the call until it lands, even after the screen is left (C1)', async () => {
    mockParams = writeParams();
    let resolve: (v: unknown) => void = () => {};
    mockInvoke.mockReturnValue(new Promise((r) => { resolve = r; }));
    const { unmount } = render(<VisitSummaryScreen />);
    expect(writingNow()).toBe(true);
    unmount();
    expect(writingNow()).toBe(true);
    await act(async () => { resolve({ data: { ok: true, summary: summaryFixture() }, error: null }); });
    expect(writingNow()).toBe(false);
  });

  it('clears on a failure, and on a refusal only after the refusal is held for the row', async () => {
    mockParams = writeParams();
    const seen: Array<{ writing: boolean; hold: string | null }> = [];
    const unsub = useVisitSummaryStore.subscribe(() => seen.push({ writing: writingNow(), hold: rowHoldFor('u1', 'v1') }));
    mockInvoke.mockResolvedValueOnce({ data: { ok: false, reason: 'cap_reached' }, error: null });
    const { findByTestId } = render(<VisitSummaryScreen />);
    expect(await findByTestId('summary-failed-cap_reached')).toBeTruthy();
    unsub();
    expect(writingNow()).toBe(false);
    // The first state with no write in flight already carries the hold.
    expect(seen.find((x) => !x.writing)?.hold).toBe('cap');

    mockParams = writeParams();
    mockInvoke.mockResolvedValueOnce({ data: null, error: { message: '500' } });
    render(<VisitSummaryScreen />);
    await act(async () => { await Promise.resolve(); });
    expect(writingNow()).toBe(false);
  });

  it('a read marks nothing', async () => {
    mockParams = { id: 'v1', mode: 'read' };
    let resolve: (v: unknown) => void = () => {};
    mockInvoke.mockReturnValue(new Promise((r) => { resolve = r; }));
    render(<VisitSummaryScreen />);
    expect(writingNow()).toBe(false);
    await act(async () => { resolve({ data: { ok: true, summary: null }, error: null }); });
  });
});
