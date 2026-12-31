import { beginGapRead, clearGapWarnings, keepGapAnswer, keptGapAnswer, noteGapEntry, onGapAnswerKept, type GapRows } from './gapWarningMemory';

const v = (id: string, ms: number) => ({ id, ms, confidence: null });
const rows = (): GapRows => ({ vomits: [v('a', 100), v('b', 200)], loggedMs: [100, 150, 200] });
beforeEach(() => clearGapWarnings());

it('the later-asked answer stands, whichever lands last', () => {
  const first = beginGapRead();
  const second = beginGapRead();
  keepGapAnswer('p', null, second);
  keepGapAnswer('p', rows(), first);
  expect(keptGapAnswer('p')).toMatchObject({ order: second.order, rows: null });
});

it('a deleted vomit goes with its own cut, and a moved one takes it along', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  noteGapEntry('b', null);
  expect(keptGapAnswer('p')?.rows).toEqual({ vomits: [v('a', 100)], loggedMs: [100, 150] });
  noteGapEntry('a', new Date(120).toISOString());
  expect(keptGapAnswer('p')?.rows).toEqual({ vomits: [v('a', 120)], loggedMs: [150, 120] });
});

it('a read that began before the delete and answers after it does not bring the vomit back', () => {
  const before = beginGapRead();
  noteGapEntry('b', null);
  keepGapAnswer('p', rows(), before);
  expect(keptGapAnswer('p')?.rows?.vomits.map((e) => e.id)).toEqual(['a']);
  // One that began after it saw the record as it is: the vomit is back because it was restored.
  keepGapAnswer('p', rows(), beginGapRead());
  expect(keptGapAnswer('p')?.rows?.vomits.map((e) => e.id)).toEqual(['a', 'b']);
});

it('tells its listeners of a change, not of an entry nothing was built from or an unreadable time', () => {
  const heard = jest.fn();
  const off = onGapAnswerKept(heard);
  keepGapAnswer('p', rows(), beginGapRead());
  expect(heard).toHaveBeenCalledTimes(1);
  noteGapEntry('elsewhere', null);
  noteGapEntry('b', 'not a time');
  expect(heard).toHaveBeenCalledTimes(1);
  expect(keptGapAnswer('p')?.rows).toEqual(rows());
  clearGapWarnings();
  expect(heard).toHaveBeenCalledTimes(2);
  off();
});

it('a move past the moment it was asked carries that moment on, before or after the read lands', () => {
  jest.useFakeTimers({ now: 1000 });
  const slow = beginGapRead();
  keepGapAnswer('p', rows(), beginGapRead());
  noteGapEntry('b', new Date(5000).toISOString());
  expect(keptGapAnswer('p')?.atMs).toBe(5000);
  keepGapAnswer('q', rows(), slow);
  expect(keptGapAnswer('q')).toMatchObject({ atMs: 5000 });
  noteGapEntry('b', null);
  expect(keptGapAnswer('p')?.atMs).toBe(5000);
  jest.useRealTimers();
});
