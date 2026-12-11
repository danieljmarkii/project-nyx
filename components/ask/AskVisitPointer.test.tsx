// CUL-3064 (visit summary PR-12c): Ask's call pointer opens the visit's summary.
//
// The Done-when test. It renders a real AskAnswerCard with the visit block the server draws
// (through the client's own parser), presses the call pointer, and mounts the real summary screen
// on the route that press produced: the screen asks summarize-visit to read that visit, and only
// that read is stubbed. The pointer's words render exactly as the plain line would.

import { act, fireEvent, render } from '@testing-library/react-native';

let mockParams: Record<string, string> = {};
const mockInvoke = jest.fn();

jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => true }));
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('../../hooks/useLiveRegionAnnouncement', () => ({ useLiveRegionAnnouncement: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, from: jest.fn() } }));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]) }) }));
jest.mock('../../lib/historyWindowFacts', () => ({ readWindowFacts: jest.fn() }));
jest.mock('./AskAnswerComponent', () => ({ AskAnswerComponent: () => null }));
jest.mock('../../lib/vetVisits', () => ({
  formatVisitDate: () => 'Sep 16',
  readVetVisitDetail: jest.fn().mockResolvedValue({ visit: { id: 'v1', pet_id: 'nyx', visited_at: '2026-09-16', vet_name: 'Dr M', notes: '' }, questions: [] }),
}));
jest.mock('../../lib/haptics', () => ({ destructiveConfirm: jest.fn() }));
jest.mock('../surfaces/waits/Tick', () => ({ Tick: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useLocalSearchParams: () => mockParams }));

import { AskAnswerCard } from './AskAnswerCard';
import VisitSummaryScreen from '../../app/vet-visits/summary/[id]';
import { askVisitPageHref, askVisitSummaryHref } from '../../lib/askVisit';
import { coerceVisitBlock, type AskAnswerBody } from '../../lib/ask';
import { useAuthStore } from '../../store/authStore';
import { useVisitSummaryStore } from '../../store/visitSummaryStore';

const PAPERWORK = "The paperwork from the visit on Sep 16 has a call instruction. Open the visit's summary to read it.";
const CAVEAT = "Written at the visit on Sep 16. It can't tell how Nyx is doing now.";

function answer(visit: unknown): AskAnswerBody {
  return {
    outcome: 'answer', substantive: true, headline: "Here's what I can tell you about Nyx's vet visits.", detail: '',
    component: null, provenance: null, safetyLead: null, readLine: null, followups: [],
    conversationCredited: true, generalMode: false, visit: coerceVisitBlock(visit),
  };
}

/** The block as the server sends it: the pointer's text in `notes`, its visit in `pointers`. */
const SERVER_BLOCK = { quotes: [], notes: [PAPERWORK, CAVEAT], pointers: [{ visit_id: 'v1', text: PAPERWORK }] };

beforeEach(() => {
  mockParams = {};
  mockInvoke.mockReset();
  useAuthStore.setState({ user: { id: 'u1' } } as never);
  useVisitSummaryStore.getState().reset();
});

it('the call pointer opens that visit\'s summary, read only', async () => {
  let href: ReturnType<typeof askVisitSummaryHref> | null = null;
  const card = render(
    <AskAnswerCard body={answer(SERVER_BLOCK)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()}
      onOpenVisitSummary={(id) => { href = askVisitSummaryHref(id); }} />,
  );
  const door = card.getByTestId('ask-visit-pointer-0-0');
  expect(door.props.accessibilityRole).toBe('button');
  expect(card.getByText(PAPERWORK)).toBeTruthy();
  fireEvent.press(door);
  card.unmount();
  expect(href).toEqual({ pathname: '/vet-visits/summary/[id]', params: { id: 'v1', mode: 'read' } });

  mockInvoke.mockResolvedValue({ data: { ok: true, summary: null }, error: null });
  mockParams = href!.params;
  render(<VisitSummaryScreen />);
  await act(async () => { await Promise.resolve(); });
  expect(mockInvoke).toHaveBeenCalledWith('summarize-visit', { body: { action: 'read', visit_id: 'v1' } });
});

it('every fixed line still renders in order; only the pointer is a door', () => {
  const onOpen = jest.fn();
  const card = render(<AskAnswerCard body={answer(SERVER_BLOCK)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitSummary={onOpen} />);
  expect(card.queryByTestId('ask-visit-note-0')).toBeNull();
  expect(card.getByTestId('ask-visit-note-1').props.children).toBe(CAVEAT);
  fireEvent.press(card.getByTestId('ask-visit-pointer-0-0'));
  expect(onOpen).toHaveBeenCalledWith('v1');
});

it('two visits on the same day with the same pointer line: one door each', () => {
  const onOpen = jest.fn();
  const block = { ...SERVER_BLOCK, pointers: [{ visit_id: 'v1', text: PAPERWORK }, { visit_id: 'v2', text: PAPERWORK }] };
  const card = render(<AskAnswerCard body={answer(block)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitSummary={onOpen} />);
  fireEvent.press(card.getByTestId('ask-visit-pointer-0-1'));
  expect(onOpen).toHaveBeenCalledWith('v2');
});

it('an older server (no pointers) still renders the line, as text that does not open', () => {
  const onOpen = jest.fn();
  const card = render(<AskAnswerCard body={answer({ quotes: [], notes: [PAPERWORK] })} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitSummary={onOpen} />);
  expect(card.getByTestId('ask-visit-note-0').props.children).toBe(PAPERWORK);
  expect(card.queryByTestId('ask-visit-pointer-0-0')).toBeNull();
});

// ── CUL-3082: a call line from a visit with no summary opens that visit's page ──────────

const NO_SUMMARY = 'The notes from the visit on Nov 14 have a call instruction. Open the visit to read them.';

it('CUL-3082: a visit door opens that visit\'s page, not a summary', () => {
  const onSummary = jest.fn();
  let href: ReturnType<typeof askVisitPageHref> | null = null;
  const block = { quotes: [], notes: [NO_SUMMARY, CAVEAT], pointers: [], visit_doors: [{ visit_id: 'v9', text: NO_SUMMARY }] };
  const card = render(
    <AskAnswerCard body={answer(block)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()}
      onOpenVisitSummary={onSummary} onOpenVisitPage={(id) => { href = askVisitPageHref(id); }} />,
  );
  const door = card.getByTestId('ask-visit-pointer-0-0');
  expect(door.props.accessibilityRole).toBe('button');
  expect(card.getByText(NO_SUMMARY)).toBeTruthy();
  fireEvent.press(door);
  expect(href).toEqual({ pathname: '/vet-visits/[id]', params: { id: 'v9' } });
  expect(onSummary).not.toHaveBeenCalled();
});

it('CUL-3082: beside a summary pointer, each line opens its own destination', () => {
  const onSummary = jest.fn();
  const onPage = jest.fn();
  const block = {
    quotes: [], notes: [PAPERWORK, NO_SUMMARY, CAVEAT],
    pointers: [{ visit_id: 'v1', text: PAPERWORK }], visit_doors: [{ visit_id: 'v9', text: NO_SUMMARY }],
  };
  const card = render(<AskAnswerCard body={answer(block)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitSummary={onSummary} onOpenVisitPage={onPage} />);
  fireEvent.press(card.getByTestId('ask-visit-pointer-0-0'));
  fireEvent.press(card.getByTestId('ask-visit-pointer-1-0'));
  expect(onSummary.mock.calls).toEqual([['v1']]);
  expect(onPage.mock.calls).toEqual([['v9']]);
  expect(card.getByTestId('ask-visit-note-2').props.children).toBe(CAVEAT);
});

it('CUL-3082: a server before visit doors leaves the line as text that does not open', () => {
  const onPage = jest.fn();
  const card = render(<AskAnswerCard body={answer({ quotes: [], notes: [NO_SUMMARY], pointers: [] })} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitPage={onPage} />);
  expect(card.getByTestId('ask-visit-note-0').props.children).toBe(NO_SUMMARY);
  expect(card.queryByTestId('ask-visit-pointer-0-0')).toBeNull();
});
