import * as fs from 'fs';
import * as path from 'path';
import { beginGapRead, clearGapWarnings, GAP_SYMPTOM_TYPE, keepGapAnswer, keptGapAnswer, nextGapOrder, noteGapEntries, noteGapEntry, onGapAnswerKept, type GapRows } from './gapWarningMemory';
import { TIMING_SYMPTOM_TYPE } from './patternsTiming';

const v = (id: string, ms: number) => ({ id, ms, confidence: null });
const rows = (): GapRows => ({ vomits: [v('a', 100), v('b', 200)], logs: [{ id: 'a', ms: 100 }, { id: 'meal', ms: 150 }, { id: 'b', ms: 200 }] });
beforeEach(() => clearGapWarnings());

it('the later-asked answer stands, whichever lands last', () => {
  const first = beginGapRead();
  const second = beginGapRead();
  const clean = { vomits: [v('a', 100)], logs: [] };
  keepGapAnswer('p', clean, second, true);
  keepGapAnswer('p', rows(), first);
  expect(keptGapAnswer('p')).toEqual({ order: second.order, rows: clean, noneOrder: second.order });
  // A later read that found one keeps when the last that found none was asked.
  keepGapAnswer('p', rows(), beginGapRead());
  expect(keptGapAnswer('p')?.noneOrder).toBe(second.order);
});

it('a deleted entry goes from both lists, and a moved one moves in both; a meal is only a cut', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  noteGapEntry('b', null);
  expect(keptGapAnswer('p')?.rows).toEqual({ vomits: [v('a', 100)], logs: [{ id: 'a', ms: 100 }, { id: 'meal', ms: 150 }] });
  noteGapEntry('a', new Date(120).toISOString());
  expect(keptGapAnswer('p')?.rows).toEqual({ vomits: [v('a', 120)], logs: [{ id: 'a', ms: 120 }, { id: 'meal', ms: 150 }] });
  noteGapEntry('meal', null);
  expect(keptGapAnswer('p')?.rows).toEqual({ vomits: [v('a', 120)], logs: [{ id: 'a', ms: 120 }] });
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

const at = (ms: number) => new Date(ms).toISOString();

it('an added vomit joins both lists, any other log one, and a look or another pet’s neither', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  noteGapEntries([
    { id: 'c', occurredAt: at(300), as: { petId: 'p', type: 'vomit' } },
    { id: 'dose', occurredAt: at(310), as: { petId: 'p', type: 'medication' } },
    { id: 'look', occurredAt: at(320), as: { petId: 'p', type: 'check_in' } },
    { id: 'theirs', occurredAt: at(330), as: { petId: 'q', type: 'vomit' } },
  ]);
  expect(keptGapAnswer('p')?.rows.vomits.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  expect(keptGapAnswer('p')?.rows.logs.map((e) => e.id)).toEqual(['a', 'meal', 'b', 'c', 'dose']);
  // Moved, removed and put back, each as a write that names only what it knows.
  noteGapEntry('c', at(305));
  expect(keptGapAnswer('p')?.rows.vomits[2]).toEqual(v('c', 305));
  noteGapEntry('c', null);
  noteGapEntry('c', at(300), { petId: 'p', type: 'vomit' });
  expect(keptGapAnswer('p')?.rows.vomits.map((e) => e.id)).toEqual(['a', 'b', 'c']);
});

it('an entry added while a read ran is in what that read keeps, at the time it has now, once', () => {
  const slow = beginGapRead();
  noteGapEntry('c', at(300), { petId: 'p', type: 'vomit' });
  noteGapEntry('c', at(305));
  keepGapAnswer('p', rows(), slow);
  expect(keptGapAnswer('p')?.rows.vomits).toEqual([v('a', 100), v('b', 200), v('c', 305)]);
  keepGapAnswer('q', rows(), slow);
  expect(keptGapAnswer('q')?.rows).toEqual(rows());
  // One the read did see is not doubled, and one asked after the write takes the record's word.
  const seen = { vomits: [v('c', 305)], logs: [] };
  keepGapAnswer('p', seen, beginGapRead());
  noteGapEntry('c', at(305), { petId: 'p', type: 'vomit' });
  expect(keptGapAnswer('p')?.rows.vomits).toEqual([v('c', 305)]);
});

it('an entry that turns out to be another pet’s leaves this one', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  noteGapEntry('b', at(200), { petId: 'q', type: 'vomit' });
  expect(keptGapAnswer('p')?.rows.vomits.map((e) => e.id)).toEqual(['a']);
});

it('a write noted late does not undo one made after it', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  const synced = nextGapOrder();
  noteGapEntry('b', at(260));
  noteGapEntries([{ id: 'b', occurredAt: at(200), order: synced }, { id: 'a', occurredAt: at(110), order: synced }]);
  expect(keptGapAnswer('p')?.rows.vomits).toEqual([v('a', 110), v('b', 260)]);
  // It still says whose entry it is: an entry no read has seen joins at the newer time.
  const added = nextGapOrder();
  noteGapEntry('new', at(310));
  noteGapEntry('gone', null);
  noteGapEntries(['new', 'gone'].map((id) => ({ id, occurredAt: at(300), order: added, as: { petId: 'p', type: 'vomit' } })));
  expect(keptGapAnswer('p')?.rows.vomits.map((e) => [e.id, e.ms])).toEqual([['a', 110], ['b', 260], ['new', 310]]);
});

describe('an edit saved over an entry another device deleted does not bring it back', () => {
  const as = { petId: 'p', type: 'vomit' };
  const ids = () => keptGapAnswer('p')?.rows.vomits.map((e) => e.id);
  beforeEach(() => keepGapAnswer('p', rows(), beginGapRead()));

  it.each([['named by the delete', as], ['never named', undefined]])('the delete noted first, %s', (_how, named) => {
    noteGapEntry('b', null, named);
    noteGapEntry('b', at(150));
    expect(ids()).toEqual(['a']);
    const slow = beginGapRead();
    noteGapEntry('b', at(160));
    keepGapAnswer('p', { vomits: [v('a', 100)], logs: [] }, slow);
    expect(ids()).toEqual(['a']);
  });

  it.each([['an entry named before', true], ['one never named', false]])('the edit noted first, the older delete after: %s', (_how, named) => {
    if (named) noteGapEntry('b', at(200), as);
    const deleted = nextGapOrder();
    noteGapEntry('b', at(150));
    noteGapEntries([{ id: 'b', occurredAt: null, as, order: deleted }]);
    expect(ids()).toEqual(['a']);
  });

  it('but a sync that restores it does, and an older delete noted late does not undo that', () => {
    const deleted = nextGapOrder();
    noteGapEntry('b', null, as);
    noteGapEntry('b', at(200), as);
    noteGapEntries([{ id: 'b', occurredAt: null, as, order: deleted }]);
    expect(ids()).toEqual(['a', 'b']);
  });
});

it('many at once redraw once', () => {
  keepGapAnswer('p', rows(), beginGapRead());
  const heard = jest.fn();
  const off = onGapAnswerKept(heard);
  noteGapEntries([1, 2, 3].map((n) => ({ id: `n${n}`, occurredAt: at(400 + n), as: { petId: 'p', type: 'meal' } })));
  expect(heard).toHaveBeenCalledTimes(1);
  off();
});

it('sign-out forgets what was written as well as what was kept', () => {
  const before = beginGapRead();
  noteGapEntry('c', at(300), { petId: 'p', type: 'vomit' });
  clearGapWarnings();
  keepGapAnswer('p', rows(), before);
  expect(keptGapAnswer('p')?.rows).toEqual(rows());
});

it('counts the type the gap lane counts', () => {
  expect(GAP_SYMPTOM_TYPE).toBe(TIMING_SYMPTOM_TYPE);
});

it('every file here that inserts an event notes one, a look aside', () => {
  const adds = fs.readdirSync(__dirname)
    .filter((f) => /\.ts$/.test(f) && !/\.(test|testutil)\.ts$/.test(f))
    .map((f) => ({ f, src: fs.readFileSync(path.join(__dirname, f), 'utf8') }))
    .filter(({ src }) => /INSERT (OR \w+ )?INTO events\b/.test(src));
  expect(adds.length).toBeGreaterThanOrEqual(7);
  expect(adds.filter(({ src }) => !/noteGapEntr(y|ies)\(/.test(src)).map(({ f }) => f)).toEqual(['looks.ts']);
});
