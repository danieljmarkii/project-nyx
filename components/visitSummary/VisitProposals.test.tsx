// The host of Save from this visit (CUL-3037): the record read, Add to this visit, and the form.

const mockRead = jest.fn();
jest.mock('../../lib/visitProposalRecord', () => {
  const actual = jest.requireActual('../../lib/visitProposalRecord');
  return { ...actual, readProposalRecord: (...a: unknown[]) => mockRead(...a), readLooseDoses: jest.fn().mockResolvedValue(null) };
});
const mockAttach = jest.fn();
const mockTakeOff = jest.fn();
jest.mock('../../lib/vetVisits', () => {
  const actual = jest.requireActual('../../lib/vetVisits');
  return { ...actual, attachToVisit: (...a: unknown[]) => mockAttach(...a), takeOffVisit: (...a: unknown[]) => mockTakeOff(...a) };
});
jest.mock('../../lib/visitLinkActions', () => ({ LINK_SNACKBAR_DELAY_MS: 0, pushLinkWrite: jest.fn() }));
const mockStartRegimen = jest.fn();
jest.mock('../../lib/medicationSetup', () => ({
  startRegimen: (...a: unknown[]) => mockStartRegimen(...a),
  updateRegimen: jest.fn(),
  endRegimen: jest.fn(),
}));
jest.mock('../../lib/db', () => ({ getLibraryMedications: jest.fn().mockResolvedValue([]) }));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { VisitProposals } from './VisitProposals';
import type { DrawnSummary } from '../../lib/visitSummaryModel';
import type { ProposalRecord } from '../../lib/visitProposalRecord';
import { usePetStore } from '../../store/petStore';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

const VISIT = 'visit-sep16';
const QUOTE = 'Treat left ear. Motozol. Once a day.';

const summary = (over: Partial<DrawnSummary> = {}): DrawnSummary => ({
  headline: { text: 'x' }, calls: [], scan: [], tally: [], found: [], decided: [],
  empty: null, notesNotRead: null, questions: [], files: [], noted: [], gaps: null, footer: 'f',
  card: { headline: 'x', callQuote: null, tally: [] },
  proposals: [{ kind: 'medicine', name: 'Motozol', quote: QUOTE, pointer: { source: 'notes', start: 0, end: QUOTE.length } }],
  ...over,
});

const record = (over: Partial<ProposalRecord> = {}): ProposalRecord => ({
  petId: 'pet-nyx',
  visitDay: '2026-09-16',
  visits: [{ id: VISIT, day: '2026-09-16', deleted: false }],
  courses: [],
  trials: [],
  facts: new Map(),
  ...over,
});

// A warm-up render that asserts nothing: it runs before the pin arms, on the real clock.
beforeAll(() => {
  mockRead.mockResolvedValue(null);
  render(<VisitProposals visitId={VISIT} summary={summary()} />).unmount();
}, 60000);

beforeEach(() => {
  mockRead.mockReset().mockResolvedValue(record());
  mockAttach.mockReset().mockResolvedValue(undefined);
  mockTakeOff.mockReset().mockResolvedValue(true);
  mockStartRegimen.mockReset().mockResolvedValue({ id: 'reg-1', visitLink: { kind: 'course', linked: true, visitDay: '2026-09-16', verdict: { allowed: true, how: 'started_on_or_after', startedOn: '2026-09-16' } } });
  // The ACTIVE pet is another one: the record's pet must name the form (C-9, G14).
  usePetStore.setState({
    pets: [{ id: 'pet-nyx', name: 'Nyx' } as never, { id: 'pet-juno', name: 'Juno' } as never],
    activePet: { id: 'pet-juno', name: 'Juno' } as never,
  });
});

it('rule 5: nothing acts before the record read answers', async () => {
  let answer: (r: ProposalRecord) => void = () => undefined;
  mockRead.mockReturnValue(new Promise((r) => { answer = r; }));
  render(<VisitProposals visitId={VISIT} summary={summary()} />);
  expect(screen.queryByTestId('proposal-medicine:motozol-make')).toBeNull();
  answer(record());
  await waitFor(() => expect(screen.getByTestId('proposal-medicine:motozol-make')).toBeTruthy());
});

it('a medicine reaches the form only through the quote tap, for the visit\'s own pet, and saves with the marker', async () => {
  render(<VisitProposals visitId={VISIT} summary={summary()} />);
  await waitFor(() => screen.getByTestId('proposal-medicine:motozol-make'));
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
  expect(screen.queryByTestId('medication-visit-quote')).toBeNull();
  expect(screen.getByText('Did Nyx start Motozol? Tap the words if so.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-started'));
  expect(screen.getByTestId('medication-visit-quote')).toBeTruthy();
  expect(screen.getByText('Add Nyx’s medication')).toBeTruthy();
});

it('rule 3: a summary that goes out of date or loses the proposal while the form is open never blocks the save', async () => {
  const view = render(<VisitProposals visitId={VISIT} summary={summary()} />);
  await waitFor(() => screen.getByTestId('proposal-medicine:motozol-make'));
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-make'));
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-started'));
  // The summary changes under the open form: out of date, and its proposal gone.
  view.rerender(<VisitProposals visitId={VISIT} summary={summary({ stale: { kind: 'notes' }, proposals: [] })} />);
  expect(screen.getByTestId('medication-visit-quote')).toBeTruthy();
  fireEvent.press(screen.getByText('Once a day'));
  fireEvent.press(screen.getByTestId('medication-started'));
  fireEvent.press(screen.getByTestId('medication-started'));
  fireEvent.press(screen.getByText('Ongoing'));
  fireEvent.press(screen.getByTestId('medication-save'));
  await waitFor(() => expect(mockStartRegimen).toHaveBeenCalledTimes(1));
  expect(mockStartRegimen.mock.calls[0][0]).toMatchObject({ petId: 'pet-nyx', vetVisitId: VISIT, visitOrigin: 'summary_made' });
});

it('a course on record adds to this visit on the tap with the summary_added marker, and never opens a form', async () => {
  mockRead.mockResolvedValue(record({
    courses: [{ kind: 'course', id: 'c1', names: ['Motozol'], startedOn: '2026-09-17', endedOn: null, active: true, vetVisitId: null, visitOrigin: null }],
    facts: new Map([['c1', { title: 'Motozol', startedOn: '2026-09-17', endedOn: null, active: true, medicationItemId: null }]]),
  }));
  render(<VisitProposals visitId={VISIT} summary={summary()} />);
  await waitFor(() => screen.getByTestId('proposal-medicine:motozol-add'));
  expect(screen.queryByTestId('proposal-medicine:motozol-make')).toBeNull();
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-add'));
  await waitFor(() => expect(mockAttach).toHaveBeenCalledWith('course', 'c1', VISIT, 'summary_added'));
  expect(screen.queryByTestId('medication-visit-quote')).toBeNull();
  expect(mockStartRegimen).not.toHaveBeenCalled();
});

it('a failed record read keeps every row waiting and says so', async () => {
  mockRead.mockRejectedValue(new Error('db'));
  render(<VisitProposals visitId={VISIT} summary={summary()} />);
  await waitFor(() => screen.getByTestId('proposal-read-failed'));
  expect(screen.queryByTestId('proposal-medicine:motozol-make')).toBeNull();
});

it('a failed Undo is said, never silent: the link is still on the visit', async () => {
  const { useSnackbarStore } = jest.requireActual('../../store/snackbarStore');
  const show = jest.spyOn(useSnackbarStore.getState(), 'show');
  mockRead.mockResolvedValue(record({
    courses: [{ kind: 'course', id: 'c1', names: ['Motozol'], startedOn: '2026-09-17', endedOn: null, active: true, vetVisitId: null, visitOrigin: null }],
    facts: new Map([['c1', { title: 'Motozol', startedOn: '2026-09-17', endedOn: null, active: true, medicationItemId: null }]]),
  }));
  render(<VisitProposals visitId={VISIT} summary={summary()} />);
  await waitFor(() => screen.getByTestId('proposal-medicine:motozol-add'));
  fireEvent.press(screen.getByTestId('proposal-medicine:motozol-add'));
  await waitFor(() => expect(show).toHaveBeenCalled());
  const [{ message, onAction }] = show.mock.calls[0] as [{ message: string; onAction: () => Promise<void> }];
  expect(message).toBe('Nyx’s Motozol added to the Sep 16 visit.');
  mockTakeOff.mockResolvedValue(false);
  await onAction();
  expect(show).toHaveBeenLastCalledWith({ message: 'Motozol is still on this visit. Take it off from the visit.' });
  show.mockRestore();
});
