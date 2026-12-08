// The in-memory handoff (CUL-3026; rls-privacy-reviewer B1): what a link from outside the app can
// never supply.
import {
  clearVisitSummaryHandoffs,
  peekLine,
  requestNotesEdit,
  stashLine,
  stashSend,
  takeNotesEdit,
  takeSend,
} from './visitSummaryHandoff';

const SEND = { notes: true, questions: false, document_ids: ['d1'], fileTitles: ['x'] };
const LINE = { heading: 'When to call', text: 'call us', pointer: { source: 'notes' as const, start: 0, end: 7 } };

beforeEach(() => clearVisitSummaryHandoffs());

it('a send set is taken once, only for its own visit, and an unknown key is nothing', () => {
  const k = stashSend('v1', SEND);
  expect(takeSend('forged', 'v1')).toBeNull();
  expect(takeSend(k, 'v2')).toBeNull();
  const k2 = stashSend('v1', SEND);
  expect(takeSend(k2, 'v1')).toEqual(SEND);
  expect(takeSend(k2, 'v1')).toBeNull();
  expect(takeSend(undefined, 'v1')).toBeNull();
});

it('a line is peeked, not consumed, and an unknown key draws nothing', () => {
  const k = stashLine('v1', LINE, false);
  expect(peekLine(k)?.line).toEqual(LINE);
  expect(peekLine(k)?.line).toEqual(LINE);
  expect(peekLine('forged')).toBeNull();
});

it('lines are bounded: the oldest is dropped past twenty', () => {
  const first = stashLine('v1', LINE, false);
  for (let i = 0; i < 20; i += 1) stashLine('v1', LINE, false);
  expect(peekLine(first)).toBeNull();
});

it('the notes request is one shot and per visit; the sign-out wipe clears everything', () => {
  requestNotesEdit('v1');
  expect(takeNotesEdit('v2')).toBe(false);
  expect(takeNotesEdit('v1')).toBe(true);
  expect(takeNotesEdit('v1')).toBe(false);
  const k = stashLine('v1', LINE, false);
  requestNotesEdit('v1');
  clearVisitSummaryHandoffs();
  expect(peekLine(k)).toBeNull();
  expect(takeNotesEdit('v1')).toBe(false);
});
