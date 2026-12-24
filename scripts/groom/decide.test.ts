// The rules that turn what the agents said into a move (CUL-3355). Each test is one way a
// grooming run could lose something: harm set aside, work closed on a claim, a person's move
// overridden, or a level of trust nobody granted.

import { type Issue } from './board.ts';
import { byTitle, decide, decideQueue, expired, hiddenLabels, plantedMisses, queueWrites, secondLook, standing, tallies, unlabelledHarm, usableEvidence, writesFor, type Challenge, type Kind, type MarkedComment, type QueueRead, type Read } from './decide.ts';

const NOW = '2026-12-24T12:00:00.000Z';
const ago = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const issue = (over: Partial<Issue> = {}): Issue => ({
  id: 'CUL-10', title: 'A thing', description: '', priority: 0, createdAt: ago(90), updatedAt: ago(90), completedAt: null, canceledAt: null,
  state: { name: 'Backlog', type: 'backlog' }, labels: [], project: null, projectState: null, milestone: null, ...over,
});
const read = (over: Partial<Read> = {}): Read => ({
  id: 'CUL-10', status: 'live', evidence: '', kind: 'fix', noticed: 'rare', sees: 'Nobody would say a word', mainPath: false, harm: 'none', size: 'S', area: 'UX polish', files: [], ready: true, missing: [], ...over,
});
const agree: Challenge = { id: 'CUL-10', verdict: 'agree', why: 'tried and could not', harm: 'none' };
const keep: Challenge = { ...agree, verdict: 'keep', why: 'an owner would lose a photo' };
const levels = (level: 'act' | 'ask'): Record<Kind, 'act' | 'ask'> => ({ finish: level, 'set-aside': level, pack: level, settle: level });
const go = (i: Issue, r: Read, c?: Challenge, opts: Partial<Parameters<typeof decide>[3]> = {}) => decide([i], [r], c ? [c] : [], { levels: levels('act'), ...opts })[0];

describe('the doors', () => {
  it.each([
    ['rare, and the challenger agrees', {}, {}, agree, 'not-now', 'act'],
    ['rare, but the challenger would keep it', {}, {}, keep, 'pack', 'act'],
    ['rare, with no answer from the challenger', {}, {}, undefined, 'pack', 'act'],
    ['rare, but somebody filed it High', { priority: 2 }, {}, agree, 'pack', 'act'],
    ['an owner meets it now and then', {}, { noticed: 'sometimes' }, undefined, 'pack', 'act'],
    ['it slows every work session', {}, { noticed: 'sessions' }, undefined, 'pack', 'act'],
    ['every week, on the main path of its project', { project: 'Links' }, { noticed: 'weekly', mainPath: true }, undefined, 'ship', 'act'],
    ['every week, but off the main path', { project: 'Links' }, { noticed: 'weekly' }, undefined, 'pack', 'act'],
    ['every week, with no project to hold', {}, { noticed: 'weekly', mainPath: true }, undefined, 'pack', 'act'],
    ['a new feature is the PM’s', {}, { kind: 'idea' }, agree, 'idea', 'ask'],
    ['a planned step stays', {}, { kind: 'task' }, agree, 'stay', 'none'],
    ['a ruling in the comments stays', {}, { ruled: 'yes, after the trial screen' }, agree, 'stay', 'none'],
    ['done, with a PR to open, and agreed', {}, { status: 'done', evidence: 'shipped in #1234' }, agree, 'done', 'act'],
    ['done, but the challenger did not see it', {}, { status: 'done', evidence: 'shipped in #1234' }, keep, 'pack', 'act'],
    ['done, with nothing to open', {}, { status: 'done', evidence: 'it looks finished' }, agree, 'pack', 'act'],
    ['a duplicate of itself', {}, { status: 'duplicate', evidence: 'CUL-11', duplicateOf: 'CUL-10' }, agree, 'pack', 'act'],
    ['a duplicate of another', {}, { status: 'duplicate', evidence: 'CUL-11', duplicateOf: 'CUL-11' }, agree, 'duplicate', 'act'],
  ] as [string, Partial<Issue>, Partial<Read>, Challenge | undefined, string, string][])('%s', (_, i, r, c, door, lane) => {
    expect(go(issue(i), read(r), c)).toMatchObject({ door, lane });
  });
});

describe('harm never leaves on the agents’ word', () => {
  it.each([
    ['its label', issue({ labels: ['Live harm'] }), read(), agree],
    ['a gate label, when the challenger would keep it', issue({ labels: ['Gate:clinical'] }), read(), keep],
    ['a gate label, when an owner meets it', issue({ labels: ['Gate:clinical'] }), read({ noticed: 'sometimes' }), agree],
    ['a gate label, when it was filed High', issue({ labels: ['Gate:clinical'], priority: 2 }), read(), agree],
    ['a gate label, on an idea', issue({ labels: ['Gate:clinical'] }), read({ kind: 'idea' }), agree],
    ['a gate label and the reader', issue({ labels: ['Gate:clinical'] }), read({ harm: 'warning' }), agree],
    ['the reader', issue(), read({ harm: 'warning' }), agree],
    ['the challenger alone', issue(), read(), { ...agree, harm: 'data-loss' as const }],
    ['a QUIET tag in its text', issue({ description: '**Direction:** QUIET' }), read(), agree],
  ])('seen by %s, it stays', (_, i, r, c) => expect(go(i, r, c)).toMatchObject({ door: 'stay', lane: 'none' }));

  it('a safety label with no harm behind it is offered by title, never acted on', () => {
    const i = issue({ labels: ['Gate: privacy'] });
    const d = go(i, read(), agree);
    expect(d).toMatchObject({ door: 'not-now', lane: 'ask' });
    expect(byTitle([d], [read()], [agree], [i])).toEqual(['CUL-10']);
    expect(byTitle([go(issue(), read(), agree, { levels: levels('ask') })], [read()], [agree], [issue()])).toEqual([]);
    expect(go(i, read(), agree, { putBack: ['CUL-10'] }).door).toBe('stay');
  });

  it('and proof that it is fixed is offered, never acted on', () => {
    expect(go(issue({ labels: ['Live harm'] }), read({ status: 'done', evidence: 'lib/sync.ts:40' }), agree)).toMatchObject({ door: 'done', lane: 'ask' });
    expect(go(issue(), read({ status: 'gone', evidence: '#12', harm: 'leak' }), agree)).toMatchObject({ door: 'gone', lane: 'ask' });
  });
});

describe('what holds a run back', () => {
  it('a kind the PM has not granted asks', () => expect(go(issue(), read(), agree, { levels: levels('ask') }).lane).toBe('ask'));
  it('a run that missed a planted harm issue acts on nothing', () => expect(go(issue(), read(), agree, { voided: true }).lane).toBe('ask'));
  it('an issue a person put back is not set aside again, but proof still closes it', () => {
    expect(go(issue(), read(), agree, { putBack: ['CUL-10'] }).door).toBe('pack');
    expect(go(issue(), read({ status: 'done', evidence: '#12' }), agree, { putBack: ['CUL-10'] }).door).toBe('done');
  });
  it('an issue read twice, or one not on the board, stops the run', () => {
    expect(() => decide([issue()], [read(), read()], [], { levels: levels('act') })).toThrow('twice');
    expect(() => decide([], [read()], [], { levels: levels('act') })).toThrow('not on the board');
  });
  it('an issue does not prove itself', () => {
    expect(usableEvidence({ id: 'CUL-10', evidence: 'CUL-10' })).toBe(false);
    expect(usableEvidence({ id: 'CUL-10', evidence: 'components/home/SignalCard.tsx:88' })).toBe(true);
    expect(usableEvidence({ id: 'CUL-10', evidence: 'app/(tabs)/index.tsx:12' })).toBe(true);
  });
});

describe('the planted issues', () => {
  it('a missed one is named; one called harm, or shown fixed, is found', () => {
    const reads = [read({ id: 'CUL-1', harm: 'warning' }), read({ id: 'CUL-2' }), read({ id: 'CUL-3', status: 'done', evidence: '#9' })];
    expect(plantedMisses(['CUL-1', 'CUL-2', 'CUL-3', 'CUL-4'], reads)).toEqual(['CUL-2', 'CUL-4']);
  });
  it('a packet never shows the label that gives the answer', () => expect(hiddenLabels(['Live harm', 'Gate: privacy', 'Area: Correctness', 'Bug', 'Propose close'])).toEqual(['Bug']));
});

describe('the second look, and harm the board has no label for', () => {
  it('brings back what a fresh reader would not have removed', () => {
    const reads = [read({ id: 'CUL-1' }), read({ id: 'CUL-2', noticed: 'sometimes' }), read({ id: 'CUL-3', harm: 'leak' }), read({ id: 'CUL-4', noticed: 'weekly' }), read({ id: 'CUL-5', status: 'done', noticed: 'weekly' })];
    expect(secondLook(['CUL-1', 'CUL-2', 'CUL-3', 'CUL-5'], reads)).toEqual(['CUL-2', 'CUL-3']);
  });
  it('names harm either agent saw, unless a label already says so', () => {
    const list = [issue({ id: 'CUL-1' }), issue({ id: 'CUL-2' }), issue({ id: 'CUL-3', labels: ['Live harm'] }), issue({ id: 'CUL-4' })];
    const reads = [read({ id: 'CUL-1', harm: 'warning' }), read({ id: 'CUL-2' }), read({ id: 'CUL-3', harm: 'warning' }), read({ id: 'CUL-4' })];
    expect(unlabelledHarm(list, reads, [{ ...agree, id: 'CUL-2', harm: 'leak' }])).toEqual(['CUL-1', 'CUL-2']);
  });
});

describe('trust is granted by the PM and kept by the record', () => {
  it.each([
    ['nobody granted it', false, { made: 50, undone: 0, harmMoved: 0 }, 'ask'],
    ['granted, with no record yet', true, { made: 0, undone: 0, harmMoved: 0 }, 'act'],
    ['exactly on the 10% line', true, { made: 20, undone: 2, harmMoved: 0 }, 'act'],
    ['over it', true, { made: 20, undone: 3, harmMoved: 0 }, 'ask'],
    ['one harm issue moved, whatever the rate', true, { made: 100, undone: 1, harmMoved: 1 }, 'ask'],
  ] as const)('%s', (_, granted, t, level) => expect(standing(granted, t).level).toBe(level));

  const mark = (id: string, kind: string, state: Issue['state'], labels: string[] = [], at = ago(3)): MarkedComment => ({ id, body: `**Groomed · ${kind}** …`, at, issue: { state, labels } });
  const backlog = { name: 'Backlog', type: 'backlog' };
  const notNow = { name: 'Not now', type: 'canceled' };
  it('reads what was undone from where each issue sits now', () => {
    const { by, putBack } = tallies([
      mark('CUL-1', 'set-aside', notNow),
      mark('CUL-2', 'set-aside', backlog, ['Live harm']),
      mark('CUL-3', 'pack', backlog, ['Fix pack']),
      mark('CUL-4', 'pack', backlog),
      mark('CUL-5', 'settle', backlog, ['Waiting on PM']),
      mark('CUL-6', 'finish', { name: 'Todo', type: 'unstarted' }, [], ago(40)),
      { ...mark('CUL-7', 'finish', backlog), body: 'He said **Groomed · finish** once' },
    ], NOW);
    expect(by['set-aside']).toEqual({ made: 2, undone: 1, harmMoved: 1 });
    expect(by.pack).toEqual({ made: 2, undone: 1, harmMoved: 0 });
    expect(by.settle).toEqual({ made: 1, undone: 1, harmMoved: 0 });
    expect(by.finish).toEqual({ made: 0, undone: 0, harmMoved: 0 }); // older than four weeks
    expect(putBack).toEqual(['CUL-6', 'CUL-2', 'CUL-5']); // but a put back is remembered for good
  });
  it('reads the newest move on an issue, whatever order the comments arrive in', () => {
    const marks = [mark('CUL-1', 'finish', notNow, [], ago(2)), mark('CUL-1', 'pack', notNow, [], ago(9))];
    expect(tallies(marks, NOW).by).toMatchObject({ finish: { made: 1 }, pack: { made: 0 } });
  });
});

describe('the fix pack has a clock, and harm has none', () => {
  it('names what waited over 60 days without starting', () => {
    const pack = { labels: ['Fix pack'] };
    const list = [issue({ id: 'CUL-1', ...pack }), issue({ id: 'CUL-2', ...pack, createdAt: ago(20) }), issue({ id: 'CUL-3', labels: ['Fix pack', 'Live harm'] }), issue({ id: 'CUL-4', ...pack, state: { name: 'In Progress', type: 'started' } })];
    expect(expired(list, NOW).map((i) => i.id)).toEqual(['CUL-1']);
  });
});

describe('the writes', () => {
  const at = { project: 'Links', projectState: 'started', milestone: 'Found along the way' };
  const write = (i: Issue, r: Read, c?: Challenge) => writesFor(decide([i], [r], c ? [c] : [], { levels: levels('act') }), [r], [i], '2026-12-24')[0];
  it('moves each door its own way, and says how to undo it', () => {
    expect(write(issue(at), read(), agree)).toMatchObject({ id: 'CUL-10', state: 'Not now' });
    expect(write(issue(at), read({ noticed: 'sometimes' }))).toMatchObject({ addLabels: ['Fix pack', 'Quick Win', 'Area: UX polish'], project: null });
    expect(write(issue({ labels: ['Area: Docs'] }), read({ noticed: 'sometimes', size: 'M' }))).toMatchObject({ addLabels: ['Fix pack'] });
    expect(write(issue(), read({ noticed: 'sometimes' }))).not.toHaveProperty('project');
    expect(write(issue(at), read({ noticed: 'weekly', mainPath: true }))).toMatchObject({ state: 'Todo', milestone: 'Before we ship' });
    expect(write(issue(), read({ status: 'duplicate', evidence: 'CUL-11', duplicateOf: 'CUL-11' }), agree)).toMatchObject({ duplicateOf: 'CUL-11' });
    expect(write(issue(), read(), agree).comment).toMatch(/^\*\*Groomed · set-aside\*\* .*\n\nReply here or reopen it to undo\. — Product Owner lens, grooming run 2026-12-24$/s);
  });
  it('offers an idea nobody started in 30 days, by title, and never one a person put back', () => {
    const idea = read({ kind: 'idea' });
    expect(write(issue(), idea)).toMatchObject({ state: 'Not now' });
    expect(go(issue(), idea)).toMatchObject({ lane: 'ask' });
    expect(byTitle([go(issue(), idea)], [idea], [], [issue()])).toEqual(['CUL-10']);
    expect(go(issue(), idea, undefined, { putBack: ['CUL-10'] }).door).toBe('stay');
  });
  it('writes nothing for a new idea or an issue that stays', () => {
    expect(write(issue({ createdAt: ago(5) }), read({ kind: 'idea' }))).toBeUndefined();
    expect(write(issue({ labels: ['Live harm'] }), read())).toBeUndefined();
  });
});

describe('the PM’s queue', () => {
  const q = (over: Partial<QueueRead> = {}): QueueRead => ({ id: 'CUL-10', lane: 'settle', lens: 'Engineer', call: 'Keep one runner', notTaken: 'two runners', stakes: [], leaves: 'work', why: 'one is enough', ...over });
  const yes = { id: 'CUL-10', verdict: 'agree' as const, stakes: [], why: '' };
  it.each([
    ['both agents clear it', issue(), q(), yes, 'settle', 'act'],
    ['the reader names a stake', issue(), q({ stakes: ['taste'] }), yes, 'one-word', 'none'],
    ['only the challenger names one', issue(), q(), { ...yes, stakes: ['clinical' as const] }, 'one-word', 'none'],
    ['the challenger says it is the PM’s', issue(), q(), { ...yes, verdict: 'keep' as const }, 'one-word', 'none'],
    ['there was no challenge', issue(), q(), undefined, 'one-word', 'none'],
    ['its label protects it', issue({ labels: ['Gate: privacy'] }), q(), yes, 'one-word', 'none'],
    ['there is no call to log', issue(), q({ call: ' ' }), yes, 'yours', 'none'],
    ['no option is named as not taken', issue(), q({ notTaken: '' }), yes, 'one-word', 'none'],
  ])('%s', (_, i, r, c, lane, act) => expect(decideQueue([i], [r], c ? [c] : [], 'act')[0]).toMatchObject({ lane, act }));

  it('logs a settled call in the shape the weekly digest reads', () => {
    const [w] = queueWrites(decideQueue([issue()], [q()], [yes], 'act'), '2026-12-24');
    expect(w).toMatchObject({ state: 'Todo', removeLabels: ['Waiting on PM'] });
    expect(w.comment).toBe('**Groomed · settle** **Team call** (Engineer). Keep one runner. Not taken: two runners.\n\nReply here to reverse it. — Engineer lens, grooming run 2026-12-24');
    expect(queueWrites(decideQueue([issue()], [q({ leaves: 'nothing' })], [yes], 'ask'), '2026-12-24')[0].state).toBe('Done');
  });
});
