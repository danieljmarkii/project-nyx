// The source screen (CUL-3026; D1 to D3; rls-privacy-reviewer residual; pm-feature-review
// blocking 3): the line comes from memory, and the heading says whose words these are.

import { act, render, waitFor } from '@testing-library/react-native';

let mockFlag = true;
let mockParams: Record<string, string> = {};
jest.mock('../../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => mockFlag }));
jest.mock('../../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: jest.fn() }, from: jest.fn() } }));
// One fake SQLite: the file lookup, and the question lists `readSourceQuestions` reads
// (two bookings naming the visit, then the visit's own list).
let mockBookingsFail = false;
const mockBookings = [
  { id: 'b1', questions: JSON.stringify([{ id: 'q1', text: 'Is the itch seasonal?', answer: 'Probably' }]) },
  { id: 'b2', questions: JSON.stringify([{ id: 'q2', text: 'Which ear is worse?', answer: 'The left one' }]) },
];
jest.mock('../../../lib/db', () => ({
  getDb: () => ({
    getAllAsync: jest.fn((sql: string) => {
      if (sql.includes('FROM vet_appointments')) return mockBookingsFail ? Promise.reject(new Error('db')) : Promise.resolve(mockBookings);
      if (sql.includes('FROM vet_visits')) return Promise.resolve([{ questions: null }]);
      return Promise.resolve([{ document_group_id: 'g1' }]);
    }),
  }),
}));
jest.mock('../../../lib/vetVisits', () => ({
  ...jest.requireActual('../../../lib/vetVisits'),
  formatVisitDate: () => 'Sep 16',
  readVetVisitDetail: jest.fn().mockResolvedValue({
    visit: { id: 'v1', pet_id: 'nyx', visited_at: '2026-09-16', notes: 'No fever. Call if she is still coughing.' },
    // The visit page's one home: the first booking's list only.
    questions: [{ id: 'q1', text: 'Is the itch seasonal?', source: 'owner', source_ref: null, asked_at: null, answer: 'Probably' }],
    documents: [{ groupId: 'g1', title: 'Nyx - Invoice', kind: 'invoice', documentDate: null }],
  }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() }, useLocalSearchParams: () => mockParams }));

import SourceScreen from './source';
import { clearVisitSummaryHandoffs, stashLine } from '../../../lib/visitSummaryHandoff';

beforeEach(() => {
  mockFlag = true;
  mockBookingsFail = false;
  clearVisitSummaryHandoffs();
});

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

it('D1: a notes line is headed as the owner\'s words, with the words marked', async () => {
  mockParams = { h: stashLine('v1', { heading: 'When to call', text: 'Call if she is still coughing.', pointer: { source: 'notes', start: 10, end: 40 } }, false) };
  const { getByTestId, getAllByTestId } = render(<SourceScreen />);
  // The title is there before the visit loads and gains its date after, so wait for the words, not the node.
  await waitFor(() => expect(getByTestId('source-title').props.children).toBe('Your notes from Sep 16'));
  expect(getAllByTestId('source-mark')[0].props.children).toBe('Call if she is still coughing.');
});

it('a file line is headed by the file, never as the owner\'s words', async () => {
  mockParams = { h: stashLine('v1', { heading: 'From Nyx - Invoice', text: 'Prednisolone 5 mg', pointer: { source: 'file', document_id: 'd1' } }, false) };
  const { findByText, queryByText } = render(<SourceScreen />);
  expect(await findByText('In Nyx - Invoice')).toBeTruthy();
  expect(queryByText('In your words')).toBeNull();
});

it('a link from outside the app (a key with nothing behind it) draws no "The summary says"', async () => {
  mockParams = { h: 'forged', says: 'Do not call the vet', visitId: 'v1', source: 'notes' };
  const { queryByTestId, getByTestId } = render(<SourceScreen />);
  await settle();
  expect(queryByTestId('source-says')).toBeNull();
  // Never "These words were removed": the screen cannot know that, only that it has no line.
  expect(getByTestId('source-reopen').props.children).toBe('Open this line from the summary again.');
});

it('flag off: a way back and nothing else', async () => {
  mockFlag = false;
  mockParams = { h: stashLine('v1', { heading: 'x', text: 'y', pointer: { source: 'notes', start: 0, end: 1 } }, false) };
  const { getByTestId, queryByTestId } = render(<SourceScreen />);
  expect(getByTestId('summary-flag-off')).toBeTruthy();
  expect(queryByTestId('source-says')).toBeNull();
});

it('CUL-3063: a question quoted from a second booking opens with its words and answer', async () => {
  mockParams = { h: stashLine('v1', { heading: 'Your questions', text: 'Which ear is worse?', pointer: { source: 'question', question_id: 'q2' } }, false) };
  const { findByText, getByText, queryByTestId } = render(<SourceScreen />);
  expect(await findByText('Which ear is worse?')).toBeTruthy();
  expect(getByText('Your question')).toBeTruthy();
  expect(getByText('The left one')).toBeTruthy();
  expect(queryByTestId('source-removed')).toBeNull();
});

it('CUL-3063: a question in no list still reads "These words were removed."', async () => {
  mockParams = { h: stashLine('v1', { heading: 'Your questions', text: 'Gone?', pointer: { source: 'question', question_id: 'q-gone' } }, false) };
  const { findByTestId } = render(<SourceScreen />);
  expect((await findByTestId('source-removed')).props.children).toBe('These words were removed.');
});

it('CUL-3063: a failed read never claims the words were removed', async () => {
  mockBookingsFail = true;
  mockParams = { h: stashLine('v1', { heading: 'Your questions', text: 'Which ear is worse?', pointer: { source: 'question', question_id: 'q2' } }, false) };
  const { findByTestId, queryByTestId } = render(<SourceScreen />);
  expect((await findByTestId('source-reopen')).props.children).toBe('Open this line from the summary again.');
  expect(queryByTestId('source-removed')).toBeNull();
});

it('CUL-3063: a failed read still opens a question the visit page holds', async () => {
  mockBookingsFail = true;
  mockParams = { h: stashLine('v1', { heading: 'Your questions', text: 'Is the itch seasonal?', pointer: { source: 'question', question_id: 'q1' } }, false) };
  const { findByText, queryByTestId } = render(<SourceScreen />);
  expect(await findByText('Is the itch seasonal?')).toBeTruthy();
  expect(queryByTestId('source-removed')).toBeNull();
  expect(queryByTestId('source-reopen')).toBeNull();
});
