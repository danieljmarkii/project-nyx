// scripts/linear/api.ts replayed against a scripted Linear (CUL-2909). The property under
// test is the one the file exists for: every lookup lands before the first mutation, so a
// command that cannot be resolved writes nothing.

import { parseArgs, replaceOnce, run, UsageError, type Deps } from './api.ts';

type Call = { query: string; variables: Record<string, unknown> };

const ISSUES: Record<string, { id: string; identifier: string; description: string }> = {
  'CUL-1': { id: 'uuid-1', identifier: 'CUL-1', description: 'Alpha line.\nBeta line.\nBeta line.' },
  'CUL-2': { id: 'uuid-2', identifier: 'CUL-2', description: '' },
};
const LABELS: Record<string, string[]> = { 'waiting on pm': ['label-wait'], 'live harm': ['label-harm'], twin: ['label-a', 'label-b'] };
const STATES: Record<string, string> = { 'in progress': 'state-progress', done: 'state-done' };
const PAGE = { id: 'project-1', name: 'Links', url: 'https://linear.app/p/links', content: '## Board\nrow one\n', updatedAt: '2026-12-21T10:00:00.000Z' };

function linear(files: Record<string, string> = {}): { deps: Deps; calls: Call[]; mutations: () => Call[] } {
  const calls: Call[] = [];
  const gql: Deps['gql'] = async (query, variables) => {
    calls.push({ query, variables });
    if (query.startsWith('mutation')) {
      if (query.includes('issueCreate')) return { issueCreate: { success: true, issue: { id: 'uuid-new', identifier: 'CUL-9', url: 'https://linear.app/i/CUL-9' } } };
      if (query.includes('commentCreate')) return { commentCreate: { success: true, comment: { id: 'comment-1', url: 'https://linear.app/c/1' } } };
      if (query.includes('projectUpdateCreate')) return { projectUpdateCreate: { success: true, projectUpdate: { id: 'update-1', url: 'https://linear.app/u/1' } } };
      if (query.includes('projectMilestoneCreate')) return { projectMilestoneCreate: { success: true, projectMilestone: { id: 'ms-2' } } };
      if (query.includes('projectCreate')) return { projectCreate: { success: true, project: { id: 'project-2', name: 'Record', url: 'https://linear.app/p/record' } } };
      if (query.includes('projectUpdate(')) return { projectUpdate: { success: true, project: { updatedAt: '2026-12-21T10:05:00.000Z' } } };
      return { ok: { success: true } };
    }
    if (query.includes('inverseRelations')) return { issue: { relations: { nodes: [] }, inverseRelations: { nodes: [{ id: 'rel-7', issue: { id: 'uuid-2' } }] } } };
    if (query.includes('project { id }')) return { issue: { project: { id: PAGE.id } } };
    if (query.includes('issue(id')) {
      const found = Object.values(ISSUES).find((i) => i.identifier === variables.id || i.id === variables.id);
      return { issue: found ? { ...found, url: `https://linear.app/i/${found.identifier}`, team: { id: 'team-1' } } : null };
    }
    if (query.includes('teams(')) return { teams: { nodes: [{ id: 'team-1' }] } };
    if (query.includes('workflowStates')) {
      const id = STATES[String(variables.name).toLowerCase()];
      return { workflowStates: { nodes: id ? [{ id, name: variables.name }] : [] } };
    }
    if (query.includes('issueLabels')) return { issueLabels: { nodes: (LABELS[String(variables.name).toLowerCase()] ?? []).map((id) => ({ id })) } };
    if (query.includes('projectMilestones')) return { project: { projectMilestones: { nodes: [{ id: 'ms-1', name: 'Found along the way', sortOrder: 500 }] } } };
    if (query.includes('projectStatuses')) return { projectStatuses: { nodes: [{ id: 'status-planned', name: 'Planned' }] } };
    if (query.includes('projects(')) return { projects: { nodes: String(variables.name).toLowerCase() === 'links' ? [PAGE] : [] } };
    if (query.includes('project(id')) return { project: PAGE };
    throw new Error(`unscripted query: ${query}`);
  };
  const read: Deps['read'] = (path) => {
    if (!(path in files)) throw new Error(`no file ${path}`);
    return files[path];
  };
  return { deps: { gql, read }, calls, mutations: () => calls.filter((c) => c.query.startsWith('mutation')) };
}

describe('parseArgs', () => {
  it('keeps positionals and collects a repeated flag', () => {
    expect(parseArgs(['issue', 'update', 'CUL-1', '--add-label', 'A', '--add-label', 'B'])).toEqual({
      positional: ['issue', 'update', 'CUL-1'],
      flags: { 'add-label': ['A', 'B'] },
    });
  });

  it('refuses a flag with no value', () => {
    expect(() => parseArgs(['comment', 'CUL-1', '--body-file'])).toThrow(UsageError);
  });
});

describe('replaceOnce', () => {
  it('replaces text that occurs once, literally', () => {
    expect(replaceOnce('a $1 b', '$1', '$&$&', 'page')).toBe('a $&$& b');
  });

  it('refuses text that is missing or repeated', () => {
    expect(() => replaceOnce('a b', 'c', 'd', 'page')).toThrow('occurs 0 times');
    expect(() => replaceOnce('a a', 'a', 'd', 'page')).toThrow('occurs 2 times');
  });
});

describe('comment', () => {
  it('posts the file body on the resolved issue', async () => {
    const l = linear({ 'body.md': '**Claimed** — branch `claude/x`' });
    await expect(run(['comment', 'CUL-1', '--body-file', 'body.md'], l.deps)).resolves.toMatchObject({ commented: 'CUL-1', id: 'comment-1' });
    expect(l.mutations()).toHaveLength(1);
    expect(l.mutations()[0].variables).toEqual({ input: { issueId: 'uuid-1', body: '**Claimed** — branch `claude/x`' } });
  });

  it('writes nothing for an empty body or an unknown issue', async () => {
    const l = linear({ 'empty.md': '  \n', 'body.md': 'text' });
    await expect(run(['comment', 'CUL-1', '--body-file', 'empty.md'], l.deps)).rejects.toThrow('empty');
    await expect(run(['comment', 'CUL-404', '--body-file', 'body.md'], l.deps)).rejects.toThrow('no issue CUL-404');
    expect(l.mutations()).toHaveLength(0);
  });
});

describe('issue update', () => {
  it('sets state, labels and a blocks relation in the right direction', async () => {
    const l = linear();
    const result = await run(['issue', 'update', 'CUL-1', '--state', 'In Progress', '--add-label', 'Waiting on PM', '--blocked-by', 'CUL-2'], l.deps);
    expect(result).toMatchObject({ updated: 'CUL-1', fields: ['stateId', 'addedLabelIds'], relations: 1 });
    const [update, relation] = l.mutations();
    expect(update.variables).toEqual({ id: 'uuid-1', input: { stateId: 'state-progress', addedLabelIds: ['label-wait'] } });
    // `--blocked-by CUL-2` means CUL-2 blocks CUL-1.
    expect(relation.variables).toEqual({ input: { type: 'blocks', issueId: 'uuid-2', relatedIssueId: 'uuid-1' } });
  });

  it('writes nothing when any one lookup fails', async () => {
    const l = linear();
    await expect(run(['issue', 'update', 'CUL-1', '--state', 'Done', '--add-label', 'No such label'], l.deps)).rejects.toThrow('matches 0 labels');
    await expect(run(['issue', 'update', 'CUL-1', '--state', 'Shipped'], l.deps)).rejects.toThrow('no state "Shipped"');
    await expect(run(['issue', 'update', 'CUL-1', '--state', 'Done', '--blocks', 'CUL-404'], l.deps)).rejects.toThrow('no issue CUL-404');
    await expect(run(['issue', 'update', 'CUL-1', '--add-label', 'twin'], l.deps)).rejects.toThrow('matches 2 labels');
    expect(l.mutations()).toHaveLength(0);
  });

  it('patches the description only when the old text occurs once', async () => {
    const l = linear({ old: 'Alpha line.', new: 'Alpha, edited.', twice: 'Beta line.' });
    await run(['issue', 'update', 'CUL-1', '--replace-old-file', 'old', '--replace-new-file', 'new'], l.deps);
    expect(l.mutations()[0].variables.input).toEqual({ description: 'Alpha, edited.\nBeta line.\nBeta line.' });
    await expect(run(['issue', 'update', 'CUL-1', '--replace-old-file', 'twice', '--replace-new-file', 'new'], l.deps)).rejects.toThrow('occurs 2 times');
    expect(l.mutations()).toHaveLength(1);
  });

  it('clears a parent with none, and resolves a milestone in the issue\'s own project', async () => {
    const l = linear();
    await run(['issue', 'update', 'CUL-1', '--parent', 'none', '--milestone', 'found along the way'], l.deps);
    expect(l.mutations()[0].variables.input).toEqual({ parentId: null, projectMilestoneId: 'ms-1' });
  });

  it('removes a relation held by the other issue, and refuses when there is none', async () => {
    const l = linear();
    await expect(run(['issue', 'update', 'CUL-1', '--unrelate', 'CUL-2'], l.deps)).resolves.toMatchObject({ unrelated: 1 });
    expect(l.mutations().map((m) => m.variables)).toEqual([{ id: 'rel-7' }]);
    await expect(run(['issue', 'update', 'CUL-2', '--unrelate', 'CUL-1'], l.deps)).rejects.toThrow('no relation between CUL-2 and CUL-1');
    expect(l.mutations()).toHaveLength(1);
  });

  it('refuses an update that changes nothing, a stray flag and half a replace', async () => {
    const l = linear({ old: 'Alpha line.' });
    await expect(run(['issue', 'update', 'CUL-1'], l.deps)).rejects.toThrow('nothing to change');
    await expect(run(['issue', 'update', 'CUL-1', '--status', 'Done'], l.deps)).rejects.toThrow('unknown flag: --status');
    await expect(run(['issue', 'update', 'CUL-1', '--replace-old-file', 'old'], l.deps)).rejects.toThrow('go together');
    await expect(run(['issue', 'update', 'CUL-1', '--replace-old-file', '-', '--replace-new-file', '-'], l.deps)).rejects.toThrow('only one file');
    // An inherited property is not a priority: it would serialise to nothing and report success.
    await expect(run(['issue', 'update', 'CUL-1', '--priority', 'constructor'], l.deps)).rejects.toThrow('--priority is one of');
    expect(l.mutations()).toHaveLength(0);
  });
});

describe('issue create', () => {
  it('files on team Culprit with labels, priority, project and parent, then relates', async () => {
    const l = linear({ 'd.md': 'TL;DR — plain English: a thing.' });
    const argv = ['issue', 'create', '--title', 'A find', '--description-file', 'd.md', '--state', 'done', '--priority', 'High'];
    const result = await run([...argv, '--label', 'Live harm', '--project', 'Links', '--milestone', 'Found along the way', '--parent', 'CUL-1', '--blocks', 'CUL-2'], l.deps);
    expect(result).toMatchObject({ created: 'CUL-9', relations: 1 });
    const [create, relation] = l.mutations();
    expect(create.variables.input).toEqual({
      teamId: 'team-1',
      title: 'A find',
      description: 'TL;DR — plain English: a thing.',
      stateId: 'state-done',
      priority: 2,
      labelIds: ['label-harm'],
      projectId: 'project-1',
      projectMilestoneId: 'ms-1',
      parentId: 'uuid-1',
    });
    expect(relation.variables).toEqual({ input: { type: 'blocks', issueId: 'uuid-new', relatedIssueId: 'uuid-2' } });
  });

  it('needs a title and a known priority, and files nothing without them', async () => {
    const l = linear();
    await expect(run(['issue', 'create'], l.deps)).rejects.toThrow('--title is required');
    await expect(run(['issue', 'create', '--title', 'x', '--priority', 'soon'], l.deps)).rejects.toThrow('--priority is one of');
    await expect(run(['issue', 'create', '--title', 'x', '--milestone', 'Found along the way'], l.deps)).rejects.toThrow('a project');
    expect(l.mutations()).toHaveLength(0);
  });
});

describe('project', () => {
  it('patches the page when it has not moved since the read', async () => {
    const l = linear({ old: 'row one', new: 'row one ✓' });
    const argv = ['project', 'update', 'Links', '--replace-old-file', 'old', '--replace-new-file', 'new', '--if-updated-at', '2026-12-21T10:00:00Z'];
    await expect(run(argv, l.deps)).resolves.toMatchObject({ updated: 'Links', updatedAt: '2026-12-21T10:05:00.000Z' });
    expect(l.mutations()[0].variables).toEqual({ id: 'project-1', input: { content: '## Board\nrow one ✓\n' } });
  });

  it('applies several replaces to one read in one write, with the summary', async () => {
    const l = linear({ a: '## Board', b: '## Board v2', c: 'row one', d: 'row 1' });
    const argv = ['project', 'update', 'Links', '--replace-old-file', 'a', '--replace-new-file', 'b', '--replace-old-file', 'c', '--replace-new-file', 'd', '--summary', '3 of 9 merged'];
    await run(argv, l.deps);
    expect(l.mutations()).toHaveLength(1);
    expect(l.mutations()[0].variables.input).toEqual({ content: '## Board v2\nrow 1\n', description: '3 of 9 merged' });
    // The second edit fails, so the first is not written either.
    await expect(run(['project', 'update', 'Links', '--replace-old-file', 'a', '--replace-new-file', 'b', '--replace-old-file', 'b', '--replace-new-file', 'd', '--replace-old-file', 'd', '--replace-new-file', 'a', '--replace-old-file', 'c', '--replace-new-file', 'a', '--replace-old-file', 'c', '--replace-new-file', 'a'], l.deps)).rejects.toThrow('occurs 0 times');
    expect(l.mutations()).toHaveLength(1);
  });

  it('writes nothing when the page moved, the name is unknown or both write forms are given', async () => {
    const l = linear({ old: 'row one', new: 'x', page: 'whole page' });
    await expect(run(['project', 'update', 'Links', '--content-file', 'page', '--if-updated-at', '2026-12-21T09:00:00Z'], l.deps)).rejects.toThrow('moved');
    await expect(run(['project', 'update', 'Nope', '--content-file', 'page'], l.deps)).rejects.toThrow('matches 0 projects');
    await expect(run(['project', 'update', 'Links', '--content-file', 'page', '--replace-old-file', 'old', '--replace-new-file', 'new'], l.deps)).rejects.toThrow(UsageError);
    expect(l.mutations()).toHaveLength(0);
  });

  it('posts a project update with a known health only', async () => {
    const l = linear({ 'u.md': '**/dispatch run**' });
    await run(['project', 'post', 'Links', '--body-file', 'u.md', '--health', 'onTrack'], l.deps);
    expect(l.mutations()[0].variables).toEqual({ input: { projectId: 'project-1', body: '**/dispatch run**', health: 'onTrack' } });
    await expect(run(['project', 'post', 'Links', '--body-file', 'u.md', '--health', 'green'], l.deps)).rejects.toThrow('--health is one of');
    expect(l.mutations()).toHaveLength(1);
  });
});

describe('a new project', () => {
  it('creates it on team Culprit, Planned unless told otherwise', async () => {
    const l = linear({ 'page.md': 'Alias: Record' });
    const argv = ['project', 'create', '--name', 'Record', '--icon', ':books:', '--summary', 'One page', '--content-file', 'page.md', '--priority', 'high'];
    await expect(run(argv, l.deps)).resolves.toMatchObject({ created: 'Record', id: 'project-2' });
    expect(l.mutations()).toHaveLength(1);
    expect(l.mutations()[0].variables).toEqual({
      input: { name: 'Record', icon: ':books:', description: 'One page', content: 'Alias: Record', priority: 2, statusId: 'status-planned', teamIds: ['team-1'] },
    });
  });

  it('writes nothing for a taken name, an unknown status or an icon that is not a shortcode', async () => {
    const l = linear();
    await expect(run(['project', 'create', '--name', 'links', '--icon', ':link:'], l.deps)).rejects.toThrow('exists');
    await expect(run(['project', 'create', '--name', 'Record', '--icon', ':books:', '--status', 'Soon'], l.deps)).rejects.toThrow('no project status');
    await expect(run(['project', 'create', '--name', 'Record', '--icon', 'books'], l.deps)).rejects.toThrow('shortcode');
    expect(l.mutations()).toHaveLength(0);
  });

  it('adds a milestone after the last one, and refuses a repeat', async () => {
    const l = linear({ 'm.md': 'Rows 01 to 04.' });
    await run(['project', 'milestone', 'Links', '--name', '1 · The page', '--description-file', 'm.md'], l.deps);
    expect(l.mutations()[0].variables).toEqual({ input: { projectId: 'project-1', name: '1 · The page', sortOrder: 1500, description: 'Rows 01 to 04.' } });
    await expect(run(['project', 'milestone', 'Links', '--name', 'found along the way'], l.deps)).rejects.toThrow('exists');
    expect(l.mutations()).toHaveLength(1);
  });

  it('links a resource by https address only', async () => {
    const l = linear();
    await run(['project', 'link', 'Links', '--label', 'Spec', '--url', 'https://github.com/x'], l.deps);
    expect(l.mutations()[0].variables).toEqual({ input: { projectId: 'project-1', label: 'Spec', url: 'https://github.com/x' } });
    await expect(run(['project', 'link', 'Links', '--label', 'Spec', '--url', 'docs/x.md'], l.deps)).rejects.toThrow('https://');
    expect(l.mutations()).toHaveLength(1);
  });
});

describe('run', () => {
  it('deletes a comment by id and refuses an unknown command', async () => {
    const l = linear();
    await expect(run(['comment-delete', 'comment-7'], l.deps)).resolves.toEqual({ deleted: 'comment-7' });
    await expect(run(['issue', 'close', 'CUL-1'], l.deps)).rejects.toThrow('unknown command: issue close');
    await expect(run([], l.deps)).rejects.toThrow('no command');
  });
});
