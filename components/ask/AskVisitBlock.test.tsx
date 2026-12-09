// CUL-3033 (visit summary PR-12; spec §5, R4): a visit quote in an Ask answer opens its source.
//
// The Done-when test. It renders a real AskAnswerCard with the visit block the server draws,
// presses the quote, and mounts PR-06's real source screen on the route that press produced: the
// marked words on that screen are the sentence Ask quoted, found in the visit's own notes. The
// handoff is the real in-memory stash (no words in the URL), and only the visit read is stubbed.

let mockParams: Record<string, string> = {};
jest.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke: jest.fn() }, from: jest.fn() } }));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]) }) }));
jest.mock('../../lib/historyWindowFacts', () => ({ readWindowFacts: jest.fn() }));
jest.mock('./AskAnswerComponent', () => ({ AskAnswerComponent: () => null }));
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => true }));
jest.mock('../../lib/vetVisits', () => ({
  formatVisitDate: () => 'Sep 16',
  readVetVisitDetail: jest.fn().mockResolvedValue({
    visit: {
      id: 'v1',
      pet_id: 'nyx',
      visited_at: '2026-09-16',
      notes: 'Ears look red.\nCall if she is still coughing on Friday.\nRecheck in two weeks.',
    },
    questions: [{ id: 'q1', text: 'Which ear was it last time?', answer: 'The left one.' }],
    documents: [],
  }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useLocalSearchParams: () => mockParams }));

import { fireEvent, render } from '@testing-library/react-native';
import { AskAnswerCard } from './AskAnswerCard';
import SourceScreen from '../../app/vet-visits/summary/source';
import { askQuoteSourceHref } from '../../lib/askVisit';
import { coerceVisitBlock, type AskAnswerBody, type AskVisitQuote } from '../../lib/ask';
import { clearVisitSummaryHandoffs } from '../../lib/visitSummaryHandoff';

const CALL = 'Call if she is still coughing on Friday.';
const CAVEAT = "Written at the visit on Sep 16. It can't tell how Nyx is doing now.";

/** The answer as the server sends it, through the client's own parser. */
function answer(visit: unknown): AskAnswerBody {
  return {
    outcome: 'answer',
    substantive: true,
    headline: 'Your notes from Sep 16 say when to call.',
    detail: '',
    component: null,
    provenance: null,
    safetyLead: null,
    readLine: null,
    followups: [],
    conversationCredited: true,
    generalMode: false,
    visit: coerceVisitBlock(visit),
  };
}

const SERVER_BLOCK = {
  quotes: [
    { visitedOn: '2026-09-16', visitedLabel: 'Sep 16', kind: 'call', quote: CALL, pointer: { source: 'notes', visit_id: 'v1', start: 15, end: 55 } },
    { visitedOn: '2026-09-16', visitedLabel: 'Sep 16', kind: 'question', quote: 'Which ear was it last time?', pointer: { source: 'question', visit_id: 'v1', question_id: 'q1' } },
  ],
  notes: [CAVEAT],
};

/** Press quote `i` in the card and return the route the press opened. */
function pressQuote(body: AskAnswerBody, i: number) {
  let opened: ReturnType<typeof askQuoteSourceHref> = null;
  const onOpen = (q: AskVisitQuote) => { opened = askQuoteSourceHref(q); };
  const card = render(<AskAnswerCard body={body} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitQuote={onOpen} />);
  fireEvent.press(card.getByTestId(`ask-visit-quote-${i}`));
  card.unmount();
  return opened as ReturnType<typeof askQuoteSourceHref>;
}

type Node = { props?: { testID?: string }; children?: (Node | string)[] | null } | Node[] | string | null;

/** Each place the call sentence is drawn, in document order: marked, or plain notes text. */
function callsInOrder(node: Node): ('plain' | 'marked')[] {
  if (!node || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(callsInOrder);
  if (node.props?.testID === 'source-mark') return ['marked'];
  return (node.children ?? []).flatMap((c) => (c === CALL ? ['plain' as const] : callsInOrder(c)));
}

beforeEach(() => {
  clearVisitSummaryHandoffs();
  mockParams = {};
});

it('a quote in an Ask answer opens the visit notes with that sentence marked', async () => {
  const href = pressQuote(answer(SERVER_BLOCK), 0);
  expect(href?.pathname).toBe('/vet-visits/summary/source');
  // Only the opaque key travels in the URL, never the words (the source screen's B1 rule).
  expect(Object.keys(href?.params ?? {})).toEqual(['h']);
  expect(JSON.stringify(href)).not.toContain('coughing');

  mockParams = href!.params;
  const screen = render(<SourceScreen />);
  expect((await screen.findByTestId('source-title')).props.children).toBe('Your notes from Sep 16');
  expect(screen.getAllByTestId('source-mark')[0].props.children).toBe(CALL);
  expect(screen.getByText('The summary says When to call:')).toBeTruthy();
});

it('a quoted question opens the question and its noted answer', async () => {
  const href = pressQuote(answer(SERVER_BLOCK), 1);
  mockParams = href!.params;
  const screen = render(<SourceScreen />);
  expect(await screen.findByText('The left one.')).toBeTruthy();
  expect(screen.getByText('The summary says Your questions:')).toBeTruthy();
});

it('with no offset from the server, the words are still found and marked', async () => {
  const block = { ...SERVER_BLOCK, quotes: [{ ...SERVER_BLOCK.quotes[0], pointer: { source: 'notes', visit_id: 'v1' } }] };
  mockParams = pressQuote(answer(block), 0)!.params;
  const screen = render(<SourceScreen />);
  expect((await screen.findAllByTestId('source-mark'))[0].props.children).toBe(CALL);
});

it('the same words twice in the notes: the server offset picks which one is marked', async () => {
  const { readVetVisitDetail } = jest.requireMock('../../lib/vetVisits') as { readVetVisitDetail: jest.Mock };
  const notes = `${CALL}\nRecheck in two weeks.\n${CALL}`;
  const second = notes.lastIndexOf(CALL);
  readVetVisitDetail.mockResolvedValueOnce({ visit: { id: 'v1', pet_id: 'nyx', visited_at: '2026-09-16', notes }, questions: [], documents: [] });
  const block = { ...SERVER_BLOCK, quotes: [{ ...SERVER_BLOCK.quotes[0], pointer: { source: 'notes', visit_id: 'v1', start: second, end: second + CALL.length } }] };
  mockParams = pressQuote(answer(block), 0)!.params;
  const screen = render(<SourceScreen />);
  // Paragraphs: the call, the recheck, the call. Walking the drawn tree in order, the first
  // call reads as plain text and the second carries the one mark.
  expect(await screen.findAllByTestId('source-mark')).toHaveLength(1);
  expect(callsInOrder(screen.toJSON())).toEqual(['plain', 'marked']);
});

it('every quote is dated and every fixed line renders, in the order the server drew them', () => {
  const block = { ...SERVER_BLOCK, notes: ["The paperwork from the visit on Sep 16 has a call instruction. Open the visit's summary to read it.", CAVEAT] };
  const card = render(<AskAnswerCard body={answer(block)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} />);
  expect(card.getByText(`“${CALL}”`)).toBeTruthy();
  expect(card.getByText('Sep 16 · Your notes')).toBeTruthy();
  expect(card.getByText('Sep 16 · Your question')).toBeTruthy();
  expect(card.getByTestId('ask-visit-note-0').props.children).toBe(block.notes[0]);
  expect(card.getByTestId('ask-visit-note-1').props.children).toBe(CAVEAT);
});

it('a quote whose source this client cannot read still renders, as text that does not open', () => {
  const block = { quotes: [{ ...SERVER_BLOCK.quotes[0], pointer: { source: 'file', visit_id: 'v1', document_id: 'd1' } }], notes: [] };
  const onOpen = jest.fn();
  const card = render(<AskAnswerCard body={answer(block)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} onOpenVisitQuote={onOpen} />);
  const row = card.getByTestId('ask-visit-quote-0');
  expect(card.getByText(`“${CALL}”`)).toBeTruthy();
  expect(row.props.accessibilityRole).toBeUndefined();
  fireEvent.press(row);
  expect(onOpen).not.toHaveBeenCalled();
});

it('an answer with no visit read draws no visit block', () => {
  const card = render(<AskAnswerCard body={answer(undefined)} petName="Nyx" onAsk={jest.fn()} onTapThrough={jest.fn()} />);
  expect(card.queryByTestId('ask-visit')).toBeNull();
});
