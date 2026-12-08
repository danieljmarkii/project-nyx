// The source screen (CUL-3026; D1 to D3; rls-privacy-reviewer residual; pm-feature-review
// blocking 3): the line comes from memory, and the heading says whose words these are.

import { act, render } from '@testing-library/react-native';

let mockFlag = true;
let mockParams: Record<string, string> = {};
jest.mock('../../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => mockFlag }));
jest.mock('../../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('../../../lib/supabase', () => ({ supabase: { functions: { invoke: jest.fn() }, from: jest.fn() } }));
jest.mock('../../../lib/db', () => ({
  getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([{ document_group_id: 'g1' }]) }),
}));
jest.mock('../../../lib/vetVisits', () => ({
  formatVisitDate: () => 'Sep 16',
  readVetVisitDetail: jest.fn().mockResolvedValue({
    visit: { id: 'v1', pet_id: 'nyx', visited_at: '2026-09-16', notes: 'No fever. Call if she is still coughing.' },
    questions: [],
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
  clearVisitSummaryHandoffs();
});

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

it('D1: a notes line is headed as the owner\'s words, with the words marked', async () => {
  mockParams = { h: stashLine('v1', { heading: 'When to call', text: 'Call if she is still coughing.', pointer: { source: 'notes', start: 10, end: 40 } }, false) };
  const { findByTestId, getAllByTestId } = render(<SourceScreen />);
  expect((await findByTestId('source-title')).props.children).toBe('Your notes from Sep 16');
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
