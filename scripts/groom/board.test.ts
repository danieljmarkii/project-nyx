// The health card and the choice of what a run reads (CUL-3355).

import { healthCard, pickReads, poolOf, projectStates, quietProjects, readingAt, renderCard, stopped, type Issue } from './board.ts';

const NOW = '2026-12-24T12:00:00.000Z';
const ago = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
let next = 1;
const issue = (over: Partial<Issue> = {}): Issue => ({
  id: `CUL-${next++}`, title: 'A thing', description: '', priority: 0, createdAt: ago(10), updatedAt: ago(1), completedAt: null, canceledAt: null,
  state: { name: 'Backlog', type: 'backlog' }, labels: [], project: null, projectState: null, milestone: null, ...over,
});
const done = (created: number, closed: number, over: Partial<Issue> = {}) => issue({ createdAt: ago(created), completedAt: ago(closed), state: { name: 'Done', type: 'completed' }, ...over });
const aside = (created: number, closed: number) => issue({ createdAt: ago(created), canceledAt: ago(closed), state: { name: 'Not now', type: 'canceled' } });
const live = { project: 'Links', projectState: 'started' };

describe('the health card', () => {
  it('rebuilds the past from dates: an issue closed 10 days ago was open 30 days ago', () => {
    const issues = [done(50, 10), issue({ createdAt: ago(50) }), issue({ createdAt: ago(5) })];
    expect(readingAt(issues, Date.parse(NOW))).toMatchObject({ open: 2, opened: 1, closed: 1, ratio: 1 });
    expect(readingAt(issues, Date.parse(ago(30)))).toMatchObject({ open: 2, closed: 0, ratio: null });
    expect(readingAt(issues, Date.parse(ago(60))).open).toBe(0);
  });

  it('setting issues aside never improves opened per closed, and is counted in the open', () => {
    const base = [issue(), issue(), done(20, 5)];
    const before = readingAt(base, Date.parse(NOW));
    const after = readingAt([...base, aside(90, 1), aside(90, 1)], Date.parse(NOW));
    expect(after.ratio).toBe(before.ratio);
    expect(after).toMatchObject({ closed: 1, setAside: 2 });
    expect(renderCard(healthCard([...base, aside(90, 1)], NOW))).toContain('1 set aside');
  });

  it('says healthy only with every measure on target, and names the direction', () => {
    const good = [done(45, 5), done(45, 5), issue({ createdAt: ago(3) })];
    expect(healthCard(good, NOW).headline).toMatch(/^Healthy, /);
    const harm = healthCard([...good, issue({ createdAt: ago(45), labels: ['Live harm'] })], NOW);
    expect(harm.headline).toMatch(/^2 of 4 on target, /);
    expect(harm.measures.find((m) => m.name.startsWith('Live harm'))).toMatchObject({ now: '1', ok: false, trend: 'worse' });
  });

  it('opens with the headline, then now beside 30, 60 and 90 days ago', () => {
    const lines = renderCard(healthCard([issue()], NOW)).split('\n');
    expect(lines[0]).toMatch(/^\*\*Backlog health: /);
    expect(lines[2]).toBe('| | Now | 30 days ago | 60 | 90 | Target | Trend |');
  });

  it('refuses a time it cannot read', () => expect(() => healthCard([], 'yesterday')).toThrow());
});

describe('what a run may read', () => {
  const quiet = new Set<string>(['Old']);
  it.each([
    ['a loose issue', {}, 'loose'],
    ['a find in a live project', { ...live, milestone: 'Found along the way' }, 'finds'],
    ['a harm issue', { labels: ['Live harm'] }, 'protected'],
    ['a privacy issue, whatever the spacing of its label', { labels: ['gate:privacy'] }, 'protected'],
    ['a planned row', { ...live, milestone: 'Phase 1' }, null],
    ['a leftover in a quiet project', { project: 'Old', projectState: 'started' }, 'finds'],
    ['the old backlog, which is no project', { project: 'Legacy Backlog', projectState: 'backlog' }, 'loose'],
    ['a numbered row in a quiet project', { project: 'Old', projectState: 'started', title: '🧭 PR-04 · Build it' }, null],
    ['started work', { state: { name: 'In Progress', type: 'started' } }, null],
    ['a question for the PM', { labels: ['Waiting on PM'] }, null],
    ['a fix pack issue', { labels: ['Fix pack'] }, null],
    ['a closed one', { state: { name: 'Done', type: 'completed' } }, null],
  ] as [string, Partial<Issue>, string | null][])('%s', (_, over, pool) => expect(poolOf(issue(over), quiet)).toBe(pool));

  it('a project is quiet once it finished something and then nothing for 30 days', () => {
    const issues = [done(90, 40, { project: 'Old', projectState: 'started' }), done(90, 5, live), issue({ project: 'New', projectState: 'planned' })];
    expect([...quietProjects(issues, NOW)]).toEqual(['Old']);
  });

  it('a stopped project whose rows are laid out in milestones is paused, and no run reads its plan', () => {
    const at = { project: 'Launch', projectState: 'started' };
    const plan = [issue({ ...at, milestone: 'Wave 5' }), issue({ ...at, milestone: 'Wave 6' }), issue({ ...at, title: 'File the trademark' }), issue(at)];
    const find = issue({ ...at, milestone: 'Found along the way' });
    const board = [done(90, 66, at), ...plan, find];
    expect(stopped(board, NOW)).toEqual({ quiet: new Set(), paused: new Set(['Launch']) });
    expect(pickReads(board, 50, NOW).map((i) => i.id)).toEqual([find.id]); // its finds are still sorted
    expect(projectStates(board, NOW)[0]).toMatchObject({ verdict: 'paused', planned: 4, finds: 1 });
    // One more loose row than laid out ones, and what is left is odds and ends.
    expect(stopped([...board, issue(at)], NOW).quiet).toEqual(new Set(['Launch']));
    // Findings are no plan, whatever milestone holds them.
    expect(stopped([done(90, 66, at), find, issue(at)], NOW).quiet).toEqual(new Set(['Launch']));
  });

  it('skips what a run read lately', () => {
    const issues = Array.from({ length: 6 }, () => issue({ labels: ['Live harm'] }));
    expect(pickReads(issues, 3, NOW, new Set(issues.slice(0, 3).map((i) => i.id))).map((i) => i.id)).toEqual(issues.slice(3).map((i) => i.id));
  });

  it('gives harm, finds and loose work a third each, harm first, and fills what is left', () => {
    const issues = [
      ...Array.from({ length: 9 }, () => issue({ labels: ['Live harm'] })),
      ...Array.from({ length: 9 }, () => issue({ ...live, milestone: 'Found along the way' })),
      issue(),
    ];
    const pools = pickReads(issues, 9, NOW).map((i) => poolOf(i, new Set()));
    expect(pools.slice(0, 3)).toEqual(['protected', 'protected', 'protected']);
    expect(pools).toHaveLength(9);
    expect(pools).toContain('loose');
    expect(new Set(pickReads(issues, 50, NOW).map((i) => i.id)).size).toBe(19);
  });
});

describe('a project can finish', () => {
  it('when its rows and its Before we ship work are closed, whatever it found along the way', () => {
    const find = issue({ ...live, milestone: 'Found along the way', labels: ['Live harm'] });
    const shipped = done(60, 3, live);
    expect(projectStates([shipped, find], NOW)).toEqual([{ project: 'Links', planned: 0, beforeShip: 0, finds: 1, harm: 1, doneLast30: 1, lastDone: shipped.completedAt, verdict: 'finish' }]);
    const must = issue({ ...live, milestone: 'Before we ship' });
    expect(projectStates([shipped, find, must], NOW)[0]).toMatchObject({ beforeShip: 1, verdict: 'moving' });
  });
  it('never calls a project that has shipped nothing finished, or stalled', () => expect(projectStates([issue({ ...live, milestone: 'Found along the way' })], NOW)[0].verdict).toBe('waiting'));
});
