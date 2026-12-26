// The rules that turn what the agents said into a move (CUL-3355). Each test is one way a
// grooming run could lose something: harm set aside, work closed on a claim, a person's move
// overridden, or a level of trust nobody granted.

import { type Issue } from './board.ts';
import { byTitle, decide, decideQueue, expired, hiddenLabels, plantedMisses, queueWrites, readLately, readList, secondLook, standing, tallies, unlabelledHarm, usableEvidence, writesFor, type Challenge, type Kind, type MarkedComment, type QueueRead, type Read } from './decide.ts';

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
const go = (i: Issue, r: Read, c?: Challenge, opts: Partial<Parameters<typeof decide>[3]> = {}) => decide([i, issue({ id: 'CUL-11' })], [r], c ? [c] : [], { levels: levels('act'), ...opts })[0];

const LINKS = { project: 'Links', projectState: 'started' };

describe('the doors', () => {
  it.each([
    ['rare, and the challenger agrees', {}, {}, agree, 'not-now', 'act'],
    ['rare, but the challenger would keep it', {}, {}, keep, 'pack', 'act'],
    ['rare, with no answer from the challenger', {}, {}, undefined, 'pack', 'act'],
    ['rare, but somebody filed it High', { priority: 2 }, {}, agree, 'pack', 'act'],
    ['an owner meets it now and then', {}, { noticed: 'sometimes' }, undefined, 'pack', 'act'],
    ['it slows every work session', {}, { noticed: 'sessions' }, undefined, 'pack', 'act'],
    ['every week, on the main path of its project', LINKS, { noticed: 'weekly', mainPath: true }, undefined, 'ship', 'act'],
    ['now and then, on the main path of its project', LINKS, { noticed: 'sometimes', mainPath: true }, undefined, 'ship', 'act'],
    ['every week, but off the main path', LINKS, { noticed: 'weekly' }, undefined, 'pack', 'act'],
    ['only sessions notice, on the main path', LINKS, { noticed: 'sessions', mainPath: true }, undefined, 'pack', 'act'],
    ['on the main path of a project that is over', { ...LINKS, projectState: 'completed' }, { noticed: 'weekly', mainPath: true }, undefined, 'pack', 'act'],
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
    expect(go(issue(), read(), agree, { putBack: ['CUL-10'] }).door).toBe('stay');
    expect(go(issue(), read({ noticed: 'sometimes' }), agree, { putBack: ['CUL-10'] }).door).toBe('stay');
    expect(go(issue(), read({ status: 'done', evidence: '#12' }), agree, { putBack: ['CUL-10'] }).door).toBe('done');
  });
  it('a project that went quiet holds nothing back: its finds go in a pack', () =>
    expect(go(issue(LINKS), read({ noticed: 'weekly', mainPath: true }), undefined, { quiet: new Set(['Links']) }).door).toBe('pack'));
  it('a duplicate closes only onto an issue that will still be there', () => {
    const [a, b] = [issue({ id: 'CUL-1' }), issue({ id: 'CUL-2' })];
    const dup = (id: string, of: string) => read({ id, status: 'duplicate', evidence: of, duplicateOf: of });
    const doors = (is: Issue[], rs: Read[]) => decide(is, rs, rs.map((r) => ({ ...agree, id: r.id })), { levels: levels('act') }).map((d) => d.door);
    expect(doors([a, b], [dup('CUL-1', 'CUL-2'), dup('CUL-2', 'CUL-1')])).toEqual(['stay', 'stay']);
    expect(doors([a, b], [dup('CUL-1', 'CUL-2'), read({ id: 'CUL-2' })])).toEqual(['stay', 'not-now']);
    expect(doors([a, issue({ id: 'CUL-2', state: { name: 'Not now', type: 'canceled' } })], [dup('CUL-1', 'CUL-2')])).toEqual(['stay']);
    expect(doors([a], [dup('CUL-1', 'CUL-404')])).toEqual(['stay']);
    expect(doors([a, b], [dup('CUL-1', 'CUL-2')])).toEqual(['duplicate']);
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

  const mark = (id: string, kind: string, state: Issue['state'], labels: string[] = [], at = ago(3), more: Partial<MarkedComment> = {}): MarkedComment => ({ id, body: `**Groomed · ${kind}** …`, at, issue: { state, labels, milestone: null }, ...more });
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
    expect(putBack).toEqual(['CUL-6', 'CUL-2', 'CUL-4', 'CUL-5']); // but a put back is remembered for good
  });
  it('a grant is judged on everything since, by its worst four weeks, and only a newer grant clears it', () => {
    const bad = [mark('CUL-1', 'set-aside', backlog, [], ago(80)), mark('CUL-2', 'set-aside', notNow, [], ago(79))];
    const good = Array.from({ length: 40 }, (_, n) => mark(`CUL-${100 + n}`, 'set-aside', notNow, [], ago(10)));
    expect(tallies([...bad, ...good], NOW, { 'set-aside': ago(90) }).by['set-aside']).toMatchObject({ made: 1, undone: 1 });
    expect(tallies([...bad, ...good], NOW, { 'set-aside': ago(30) }).by['set-aside']).toMatchObject({ made: 40, undone: 0 });
    const harm = [mark('CUL-1', 'set-aside', backlog, ['Live harm'], ago(80)), ...good];
    expect(tallies(harm, NOW, { 'set-aside': ago(90) }).by['set-aside'].harmMoved).toBe(1);
    expect(tallies(harm, NOW, { 'set-aside': ago(70) }).by['set-aside'].harmMoved).toBe(0);
  });
  it('counts what a person did in every way they can undo it', () => {
    const inShip = { issue: { state: { name: 'Todo', type: 'unstarted' }, labels: [], milestone: 'Before we ship' } };
    const { by, toRead } = tallies([
      mark('CUL-1', 'ship', backlog, [], ago(3), inShip),
      mark('CUL-2', 'ship', { name: 'Todo', type: 'unstarted' }), // taken out of the milestone
      mark('CUL-3', 'pack', { name: 'Todo', type: 'unstarted' }, ['Live harm']), // harm the run missed
      mark('CUL-4', 'pack', { name: 'In Progress', type: 'started' }, [], ago(3), { answered: true }), // a session at work
      mark('CUL-5', 'finish', { name: 'Done', type: 'completed' }, ['Live harm']), // closed with proof
      mark('CUL-6', 'finish', { name: 'Done', type: 'completed' }, [], ago(3), { answered: true }),
      mark('CUL-7', 'settle', { name: 'Todo', type: 'unstarted' }, [], ago(3), { answered: true }),
    ], NOW);
    expect(by.pack).toEqual({ made: 4, undone: 2, harmMoved: 1 });
    expect(by.finish).toEqual({ made: 2, undone: 1, harmMoved: 0 });
    expect(by.settle).toEqual({ made: 1, undone: 1, harmMoved: 0 });
    expect(toRead).toEqual(['CUL-6', 'CUL-7']);
  });
  it('harm found later counts against the move that missed it, even where the issue still sits', () => {
    const { by } = tallies([mark('CUL-1', 'pack', backlog, ['Fix pack', 'Live harm']), mark('CUL-2', 'set-aside', notNow, ['Live harm'])], NOW);
    expect(by.pack).toEqual({ made: 1, undone: 0, harmMoved: 1 });
    expect(by['set-aside']).toEqual({ made: 1, undone: 0, harmMoved: 1 });
  });
  it('reads the newest move on an issue, whatever order the comments arrive in', () => {
    const marks = [mark('CUL-1', 'finish', notNow, [], ago(2)), mark('CUL-1', 'pack', notNow, [], ago(9))];
    expect(tallies(marks, NOW).by).toMatchObject({ finish: { made: 1 }, pack: { made: 0 } });
  });
});

describe('the fix pack has a clock, and harm has none', () => {
  it('remembers what a run read for 60 days, and the list is no move', () => {
    const list = (at: string, ids: string[]): MarkedComment => ({ id: 'CUL-1962', body: readList(ids, '2026-12-24'), at, issue: { state: { name: 'Todo', type: 'unstarted' }, labels: [], milestone: null } });
    const marks = [list(ago(3), ['CUL-7', 'CUL-80']), list(ago(61), ['CUL-9'])];
    expect(readLately(marks, NOW)).toEqual(new Set(['CUL-7', 'CUL-80'])); // not the count, the date or the 60
    expect(marks[0].body).not.toMatch(/CUL-/);
    expect(tallies(marks, NOW)).toMatchObject({ putBack: [], toRead: [] });
  });
  it('names what waited over 60 days in the pack, however old the issue is', () => {
    const pack = { labels: ['Fix pack'] };
    const list = [issue({ id: 'CUL-1', ...pack }), issue({ id: 'CUL-2', ...pack }), issue({ id: 'CUL-3', labels: ['Fix pack', 'Live harm'] }), issue({ id: 'CUL-4', ...pack, state: { name: 'In Progress', type: 'started' } }), issue({ id: 'CUL-5', ...pack })];
    const joined = (id: string, days: number): MarkedComment => ({ id, body: '**Groomed · pack** …', at: ago(days), issue: { state: list[0].state, labels: [], milestone: null } });
    const marks = [joined('CUL-1', 70), joined('CUL-2', 2), joined('CUL-3', 70), joined('CUL-4', 70)];
    expect(expired(list, marks, NOW).map((i) => i.id)).toEqual(['CUL-1']);
  });
});

describe('the writes', () => {
  const at = { project: 'Links', projectState: 'started', milestone: 'Found along the way' };
  const write = (i: Issue, r: Read, c?: Challenge) => writesFor([go(i, r, c)], [r], [i], '2026-12-24')[0];
  it('moves each door its own way, and says how to undo it', () => {
    expect(write(issue(at), read(), agree)).toMatchObject({ id: 'CUL-10', state: 'Not now' });
    expect(write(issue(at), read({ noticed: 'sometimes' }))).toMatchObject({ addLabels: ['Fix pack', 'Quick Win', 'Area: UX polish'], project: null });
    expect(write(issue({ labels: ['Area: Docs'] }), read({ noticed: 'sometimes', size: 'M' }))).toMatchObject({ addLabels: ['Fix pack'] });
    expect(write(issue(), read({ noticed: 'sometimes' }))).not.toHaveProperty('project');
    expect(write(issue(at), read({ noticed: 'weekly', mainPath: true }))).toMatchObject({ state: 'Todo', milestone: 'Before we ship' });
    expect(write(issue(), read({ status: 'duplicate', evidence: 'CUL-11', duplicateOf: 'CUL-11' }), agree)).toMatchObject({ duplicateOf: 'CUL-11' });
    expect(write(issue(), read(), agree).comment).toMatch(/^\*\*Groomed · set-aside\*\* .*\n\nReopen it to undo, or reply here\. — Product Owner lens, grooming run 2026-12-24$/s);
    expect(write(issue(at), read({ noticed: 'sometimes' })).comment).toContain('Take the Fix pack label off to undo.');
    expect(write(issue(at), read({ noticed: 'weekly', mainPath: true })).comment).toMatch(/^\*\*Groomed · ship\*\*/);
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

  it('a question nobody asks any more leaves the queue only when both readers say so', () => {
    const none = q({ lane: 'no-question', call: '', notTaken: '', leaves: 'nothing', why: 'You ruled it on December 14' });
    expect(decideQueue([issue()], [none], [yes], 'act')[0]).toMatchObject({ lane: 'no-question', act: 'act', closes: true });
    expect(decideQueue([issue()], [none], [{ ...yes, verdict: 'keep' }], 'act')[0]).toMatchObject({ lane: 'yours', act: 'none' });
    expect(decideQueue([issue()], [none], [], 'act')[0]).toMatchObject({ lane: 'yours', act: 'none' });
    const guarded = decideQueue([issue({ labels: ['Live harm'] })], [none], [yes], 'act');
    expect(guarded[0]).toMatchObject({ act: 'ask', closes: false });
    expect(queueWrites(guarded, '2026-12-24')[0]).toEqual(expect.not.objectContaining({ state: expect.anything() }));
  });
  it('a question a person put back stays theirs', () => {
    expect(decideQueue([issue()], [q()], [yes], 'act', ['CUL-10'])[0]).toMatchObject({ act: 'none' });
    expect(decideQueue([issue()], [q({ lane: 'no-question' })], [yes], 'act', ['CUL-10'])[0]).toMatchObject({ lane: 'yours', act: 'none' });
  });
  it('logs a settled call in the shape the weekly digest reads', () => {
    const [w] = queueWrites(decideQueue([issue()], [q()], [yes], 'act'), '2026-12-24');
    expect(w).toMatchObject({ state: 'Todo', removeLabels: ['Waiting on PM'] });
    expect(w.comment).toBe('**Groomed · settle** **Team call** (Engineer). Keep one runner. Not taken: two runners.\n\nReply here to reverse it. — Engineer lens, grooming run 2026-12-24');
    expect(queueWrites(decideQueue([issue()], [q({ leaves: 'nothing' })], [yes], 'ask'), '2026-12-24')[0].state).toBe('Done');
  });
});
