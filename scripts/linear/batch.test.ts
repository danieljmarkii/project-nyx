// `issue batch` replayed against a small Linear that keeps its state (CUL-3355). The two
// properties a grooming run leans on: nothing is written unless every name resolves, and the
// undo file, run as a batch, puts the board back exactly as it was.

import { run, type BatchItem, type Deps } from './api.ts';

type Row = { id: string; state: string; labels: string[]; project: string | null; milestone: string | null; relations: { id: string; type: string; to: string }[]; comments: string[] };
const STATES = ['Backlog', 'Todo', 'Done', 'Canceled', 'Duplicate', 'Not now'];
const LABELS = ['Fix pack', 'Waiting on PM', 'Live harm'];
const MILESTONES: Record<string, string[]> = { Links: ['Found along the way', 'Before we ship'], Record: ['Found along the way'] };

const board = (): Row[] => [
  { id: 'CUL-1', state: 'Backlog', labels: ['Live harm'], project: 'Links', milestone: 'Found along the way', relations: [], comments: [] },
  { id: 'CUL-2', state: 'Todo', labels: ['Waiting on PM'], project: null, milestone: null, relations: [], comments: [] },
  { id: 'CUL-3', state: 'Backlog', labels: [], project: 'Record', milestone: null, relations: [], comments: [] },
];

function linear(items: BatchItem[], rows = board(), refuse: string[] = [], mute: string[] = []) {
  const files: Record<string, string> = { 'in.json': JSON.stringify(items) };
  const mutations: string[] = [];
  const byId = (id: unknown) => rows.find((r) => r.id === id || `uuid-${r.id}` === id);
  const names = (list: string[], prefix: string, want: unknown) => list.filter((n) => n.toLowerCase() === String(want).toLowerCase()).map((name) => ({ id: `${prefix}${name}`, name }));
  const gql: Deps['gql'] = async (query, v) => {
    if (query.startsWith('mutation')) {
      mutations.push(query);
      const input = (v.input ?? {}) as Record<string, unknown>;
      if (query.includes('issueRelationDelete')) {
        for (const row of rows) row.relations = row.relations.filter((x) => x.id !== v.id);
        return { issueRelationDelete: { success: true } };
      }
      if (query.includes('issueRelationCreate')) {
        const row = byId(input.issueId) as Row;
        const to = String(input.relatedIssueId);
        row.relations = row.relations.filter((x) => !(x.to === to && x.type === 'related')); // the link becomes the new kind
        row.relations.push({ id: `${row.id}:${String(input.type)}:${to}`, type: String(input.type), to });
        if (input.type === 'duplicate') row.state = 'Duplicate';
        return { issueRelationCreate: { success: true } };
      }
      if (query.includes('commentCreate')) {
        if (mute.includes((byId(input.issueId) as Row).id)) throw new Error('the line dropped');
        (byId(input.issueId) as Row).comments.push(String(input.body));
        return { commentCreate: { success: true } };
      }
      if (query.includes('issueUpdate')) {
        const row = byId(v.id) as Row;
        if (refuse.includes(row.id)) throw new Error('Linear said no');
        const strip = (x: unknown) => String(x).replace(/^[a-z]+:/, '');
        if (input.stateId) row.state = strip(input.stateId);
        row.labels = row.labels.filter((l) => !((input.removedLabelIds as string[]) ?? []).map(strip).includes(l)).concat(((input.addedLabelIds as string[]) ?? []).map(strip));
        if ('projectId' in input) {
          row.project = input.projectId === null ? null : strip(input.projectId);
          row.milestone = null; // Linear drops the milestone with the project
        }
        if ('projectMilestoneId' in input) row.milestone = input.projectMilestoneId === null ? null : strip(input.projectMilestoneId);
        return { issueUpdate: { success: true } };
      }
      if (query.includes('projectUpdate(')) return { projectUpdate: { success: true, project: { updatedAt: '2026-12-24T00:01:00.000Z' } } };
      return { ok: { success: true } };
    }
    if (query.includes('inverseRelations')) {
      const row = byId(v.id) as Row;
      return {
        issue: {
          relations: { nodes: row.relations.map((r) => ({ id: r.id, type: r.type, relatedIssue: { id: r.to } })) },
          inverseRelations: { nodes: rows.flatMap((o) => o.relations.filter((r) => r.to === `uuid-${row.id}`).map((r) => ({ id: r.id, type: r.type, issue: { id: `uuid-${o.id}` } }))) },
        },
      };
    }
    if (query.includes('comments(')) {
      return { issue: { comments: { nodes: (byId(v.id) as Row).comments.map((body) => ({ body })) } } };
    }
    if (query.includes('issue(id')) {
      const row = byId(v.id);
      if (!row) return { issue: null };
      return {
        issue: {
          id: `uuid-${row.id}`, identifier: row.id, url: '', description: '', team: { id: 'team' }, state: { name: row.state },
          labels: { nodes: row.labels.map((name) => ({ name })) },
          project: row.project ? { id: `project:${row.project}`, name: row.project } : null,
          projectMilestone: row.milestone ? { name: row.milestone } : null,
        },
      };
    }
    if (query.includes('teams(')) return { teams: { nodes: [{ id: 'team' }] } };
    if (query.includes('workflowStates')) return { workflowStates: { nodes: 'name' in v ? names(STATES, 'state:', v.name) : STATES.map((name) => ({ id: name, name })) } };
    if (query.includes('issueLabels')) return { issueLabels: { nodes: names(LABELS, 'label:', v.name) } };
    if (query.includes('projectMilestones')) return { project: { projectMilestones: { nodes: (MILESTONES[String(v.id ?? v.project).replace('project:', '')] ?? []).map((name) => ({ id: `ms:${name}`, name, sortOrder: 1 })) } } };
    if (query.includes('projectStatuses')) return { projectStatuses: { nodes: [{ id: 'status-done', name: 'Completed' }] } };
    if (query.includes('projects(')) return { projects: { nodes: names(Object.keys(MILESTONES), 'project:', v.name) } };
    if (query.includes('project(id')) return { project: { id: 'project:Links', name: 'Links', url: '', content: '', updatedAt: '2026-12-24T00:00:00.000Z' } };
    throw new Error(`unscripted query: ${query}`);
  };
  const deps: Deps = {
    gql,
    read: (p) => {
      if (!(p in files)) throw new Error(`no file ${p}`);
      return files[p];
    },
    write: (p, text) => {
      if (p in files) throw new Error(`${p} exists`);
      files[p] = text;
    },
  };
  return { deps, rows, files, mutations };
}

const APPLY = ['issue', 'batch', '--file', 'in.json', '--undo-file', 'undo.json'];
const ITEMS: BatchItem[] = [
  { id: 'CUL-1', project: null, addLabels: ['Fix pack'], comment: 'Joined the pack.' },
  { id: 'CUL-2', state: 'Done', removeLabels: ['waiting on pm'], comment: 'Settled.' },
  { id: 'CUL-3', duplicateOf: 'CUL-1', comment: 'Same as CUL-1.' },
];
const shape = (rows: Row[]) => rows.map(({ comments: _comments, ...r }) => ({ ...r, labels: [...r.labels].sort() }));

describe('issue batch', () => {
  it('moves every issue, and its undo file run as a batch puts the board back', async () => {
    const l = linear(ITEMS);
    expect(await run(APPLY, l.deps)).toEqual({ changed: 3, unchanged: 0, failed: [], undo: 'undo.json' });
    expect(l.rows.map((r) => [r.id, r.state, r.project, r.labels])).toEqual([
      ['CUL-1', 'Backlog', null, ['Live harm', 'Fix pack']],
      ['CUL-2', 'Done', null, []],
      ['CUL-3', 'Duplicate', 'Record', []],
    ]);
    await run(['issue', 'batch', '--file', 'undo.json', '--is-undo', 'yes'], l.deps);
    expect(shape(l.rows)).toEqual(shape(board()));
  });

  it.each([
    ['a state nobody made', { id: 'CUL-2', state: 'Someday' }],
    ['a label nobody made', { id: 'CUL-2', addLabels: ['Sprint'] }],
    ['a milestone the project lacks', { id: 'CUL-3', milestone: 'Before we ship' }],
    ['a milestone with no project', { id: 'CUL-2', milestone: 'Before we ship' }],
    ['an issue that is not there', { id: 'CUL-99', state: 'Done' }],
  ] as [string, BatchItem][])('writes nothing at all when one item names %s', async (_, bad) => {
    const l = linear([ITEMS[0], bad]);
    await expect(run(APPLY, l.deps)).rejects.toThrow();
    expect(l.mutations).toEqual([]);
    expect(l.files['undo.json']).toBeUndefined();
  });

  it('needs an undo file, and never writes over an old one', async () => {
    const l = linear(ITEMS);
    await expect(run(['issue', 'batch', '--file', 'in.json'], l.deps)).rejects.toThrow('--undo-file');
    l.files['undo.json'] = 'yesterday';
    await expect(run(APPLY, l.deps)).rejects.toThrow('exists');
    expect(l.mutations).toEqual([]);
    expect(l.files['undo.json']).toBe('yesterday');
  });

  it('finishes a run that broke: one refusal and one lost comment, with the first undo file still whole', async () => {
    const refused = ['CUL-1'];
    const mute = ['CUL-2'];
    const l = linear(ITEMS, board(), refused, mute);
    expect(await run(APPLY, l.deps)).toMatchObject({ changed: 1, failed: [{ id: 'CUL-1', error: 'Linear said no' }, { id: 'CUL-2', error: 'the line dropped' }] });
    expect(l.rows[1]).toMatchObject({ state: 'Done', comments: [] }); // moved, and nothing says why
    refused.pop();
    mute.pop();
    expect(await run([...APPLY, '--resume', 'yes'], l.deps)).toMatchObject({ changed: 1, commentsRepaired: 1, unchanged: 1, failed: [] });
    expect(l.rows.map((r) => r.comments.length)).toEqual([1, 1, 1]);
    await run(['issue', 'batch', '--file', 'undo.json', '--is-undo', 'yes'], l.deps);
    expect(shape(l.rows)).toEqual(shape(board()));
  });

  it('a resume leaves alone what a person changed in between', async () => {
    const rows = board();
    rows[1] = { ...rows[1], state: 'Done', labels: [] }; // already as asked, so the undo file never names it
    const l = linear(ITEMS, rows);
    await run(APPLY, l.deps);
    l.rows[1].state = 'Todo';
    expect(await run([...APPLY, '--resume', 'yes'], l.deps)).toMatchObject({ failed: [{ id: 'CUL-2' }] });
    expect(l.rows[1].state).toBe('Todo');
  });

  it.each([
    ['related already', 'Backlog', 'related'],
    ['a duplicate already', 'Duplicate', 'duplicate'],
  ])('an undo keeps the link two issues had before: %s', async (_, state, type) => {
    const before = () => board().map((r) => (r.id === 'CUL-3' ? { ...r, state, relations: [{ id: `CUL-3:${type}:uuid-CUL-1`, type, to: 'uuid-CUL-1' }] } : r));
    const l = linear(ITEMS, before());
    await run(APPLY, l.deps);
    expect(l.rows[2].relations.map((r) => r.type)).toEqual(['duplicate']);
    await run(['issue', 'batch', '--file', 'undo.json', '--is-undo', 'yes'], l.deps);
    expect(shape(l.rows)).toEqual(shape(before()));
  });

  it('an empty list changes nothing and is no error: a run with nothing granted writes one', async () => {
    const l = linear([]);
    expect(await run(APPLY, l.deps)).toMatchObject({ changed: 0, failed: [] });
    expect(l.mutations).toEqual([]);
  });

  it('refuses an id twice, and a field it does not know', async () => {
    for (const items of [[ITEMS[0], ITEMS[0]], [{ id: 'CUL-1', priority: 1 } as BatchItem]]) {
      const l = linear(items);
      await expect(run(APPLY, l.deps)).rejects.toThrow();
      expect(l.mutations).toEqual([]);
    }
  });
});

describe('the settings a grooming run needs', () => {
  const none = () => linear([]);
  it('creates a status and a label once, and refuses a second of the same name', async () => {
    const l = none();
    await run(['state', 'create', '--name', 'Later', '--type', 'canceled', '--color', '#6b6f76'], l.deps);
    await run(['label', 'create', '--name', 'New one', '--color', '#6b6f76'], l.deps);
    expect(l.mutations).toHaveLength(2);
    await expect(run(['state', 'create', '--name', 'not now', '--type', 'canceled', '--color', '#6b6f76'], l.deps)).rejects.toThrow('exists');
    await expect(run(['label', 'create', '--name', 'fix pack', '--color', '#6b6f76'], l.deps)).rejects.toThrow('exists');
    await expect(run(['state', 'create', '--name', 'X', '--type', 'parked', '--color', '#6b6f76'], l.deps)).rejects.toThrow('--type');
    expect(l.mutations).toHaveLength(2);
  });
  it('turns automatic closing off, and refuses a period Linear does not offer', async () => {
    const l = none();
    expect(await run(['team', 'auto-close', 'off'], l.deps)).toEqual({ autoClose: 'off' });
    await expect(run(['team', 'auto-close', '5'], l.deps)).rejects.toThrow('auto-close');
    expect(l.mutations).toHaveLength(1);
  });
  it('sets a project status, and refuses one that is not there', async () => {
    const l = none();
    await run(['project', 'update', 'Links', '--status', 'completed'], l.deps);
    expect(l.mutations).toHaveLength(1);
    await expect(run(['project', 'update', 'Links', '--status', 'Finished'], l.deps)).rejects.toThrow('no project status');
    expect(l.mutations).toHaveLength(1);
  });
});
