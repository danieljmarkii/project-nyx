// Linear writes without the claude.ai connector (CUL-2909). Pure: the caller hands in the
// transport and the file reads, so every command replays in a test with no network.
//
// WHY. A connector tool's "Always allow" lives on claude.ai, outranks every repo allow
// rule (`decision_reason_rule_source: mcpServerPolicy`) and reverted five times between
// 2026-11-25 and 2026-12-19; no session can read or reset it, and a dispatched child on
// that prompt sits until the PM finds it. A shell command is governed by the repo's own
// allow list, which has never reverted. So the writes go here; reads stay on the connector,
// where Auto mode never asks.
//
// Every lookup runs before the first mutation: a misspelt state or label fails the command
// with nothing written, so a half-applied update is only ever a network fault mid-run.

export type Gql = (query: string, variables: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type Deps = {
  gql: Gql;
  read: (path: string) => string; // `-` is stdin
  write?: (path: string, text: string) => void; // `issue batch`'s undo file; refuses to overwrite
};

export class UsageError extends Error {}

const TEAM_KEY = 'CUL';
const PRIORITY: Record<string, number> = { none: 0, urgent: 1, high: 2, medium: 3, low: 4 };
const HEALTH = ['onTrack', 'atRisk', 'offTrack'];
const RELATION_FLAGS = ['blocks', 'blocked-by', 'related', 'duplicate-of'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const USAGE = `Linear writes for sessions (CUL-2909). Reads stay on the connector.

  whoami
  issue get <CUL-NNN>
  issue create --title <t> [--description-file <f>] [--state <name>] [--priority urgent|high|medium|low|none]
               [--label <name>]... [--project <name>] [--milestone <name>] [--parent <CUL-NNN>]
               [--blocks <CUL-NNN>]... [--blocked-by <CUL-NNN>]... [--related <CUL-NNN>]...
  issue update <CUL-NNN> [--title <t>] [--description-file <f>] [(--replace-old-file <f> --replace-new-file <f>)...]
               [--state <name>] [--priority <p>] [--add-label <name>]... [--remove-label <name>]...
               [--project <name>|none] [--milestone <name>|none] [--parent <CUL-NNN>|none]
               [--blocks <CUL-NNN>]... [--blocked-by <CUL-NNN>]... [--related <CUL-NNN>]... [--duplicate-of <CUL-NNN>]
               [--unrelate <CUL-NNN>]...   (removes every relation between the two, either direction)
  issue batch --file <json> (--undo-file <new json> [--resume yes] | --is-undo yes)   (many issues; the undo file is itself a batch; --resume finishes a run that broke, with its own undo file)
  comment <CUL-NNN> --body-file <f> [--reply-to <comment id>]
  comment-delete <comment id>
  project create --name <n> --icon <:shortcode:> [--summary <text>] [--content-file <f>] [--status <name>] [--priority <p>]
  project milestone <name|id> --name <n> [--description-file <f>]   (milestones keep the order they are added in)
  project link <name|id> --label <text> --url <https://…>
  project update <name|id> [--content-file <f> | (--replace-old-file <f> --replace-new-file <f>)...] [--summary <text>]
                 [--status <name>] [--if-updated-at <ISO>]
  project post <name|id> --body-file <f> [--health onTrack|atRisk|offTrack]
  state create --name <n> --type backlog|unstarted|started|completed|canceled --color <#rrggbb> [--description <text>]
  label create --name <n> --color <#rrggbb> [--description <text>]
  team auto-close off|<months>

A file of \`-\` reads stdin (once per command). Every command prints one JSON line.`;

type Flags = Record<string, string[]>;

// `--flag value` pairs after the positionals. Every flag takes exactly one value, so a
// body that begins with `--` cannot be mistaken for a flag: bodies only arrive by file.
export function parseArgs(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined) throw new UsageError(`${arg} needs a value`);
    (flags[arg.slice(2)] ??= []).push(value);
    i += 1;
  }
  return { positional, flags };
}

function one(flags: Flags, name: string): string | undefined {
  const values = flags[name];
  if (!values) return undefined;
  if (values.length > 1) throw new UsageError(`--${name} given ${values.length} times; it takes one value`);
  return values[0];
}

function known(flags: Flags, allowed: string[]): void {
  const stray = Object.keys(flags).filter((f) => !allowed.includes(f));
  if (stray.length) throw new UsageError(`unknown flag${stray.length > 1 ? 's' : ''}: ${stray.map((f) => `--${f}`).join(', ')}`);
}

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined || value === '') throw new UsageError(`${what} is required`);
  return value;
}

// The text must sit in the page exactly once: zero means the page moved since it was read,
// two means the edit is ambiguous. Either way nothing is written.
export function replaceOnce(text: string, oldText: string, newText: string, what: string): string {
  if (!oldText) throw new UsageError(`${what}: the text to replace is empty`);
  const count = text.split(oldText).length - 1;
  if (count !== 1) throw new Error(`${what}: the text to replace occurs ${count} times, not once; nothing written`);
  return text.replace(oldText, () => newText);
}

// `--replace-old-file` / `--replace-new-file` pairs, applied in order to one read of the
// text, so several edits to a page land in one write or not at all.
function replacePairs(deps: Deps, flags: Flags, text: string, what: string): string | undefined {
  const olds = flags['replace-old-file'] ?? [];
  const news = flags['replace-new-file'] ?? [];
  if (olds.length !== news.length) throw new UsageError('--replace-old-file and --replace-new-file go together, one pair per edit');
  if (!olds.length) return undefined;
  return olds.reduce((current, oldFile, i) => replaceOnce(current, deps.read(oldFile), deps.read(news[i]), what), text);
}

type Node = { id: string; name?: string };
type Issue = { id: string; identifier: string; url: string; description: string | null; team: { id: string } };
type Project = { id: string; name: string; url: string; content: string | null; updatedAt: string };

function nodes(data: Record<string, unknown>, key: string): Node[] {
  const field = data[key] as { nodes?: Node[] } | undefined;
  return field?.nodes ?? [];
}

const ISSUE_FIELDS = 'id identifier title url description team { id } state { name } labels { nodes { id name } }';

async function issue(gql: Gql, id: string): Promise<Issue> {
  const data = await gql(`query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id });
  const found = data.issue as Issue | null | undefined;
  if (!found) throw new Error(`no issue ${id}`);
  return found;
}

async function team(gql: Gql): Promise<string> {
  const data = await gql('query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }', { key: TEAM_KEY });
  const [found] = nodes(data, 'teams');
  if (!found) throw new Error(`no team ${TEAM_KEY}`);
  return found.id;
}

async function state(gql: Gql, teamId: string, name: string): Promise<string> {
  const data = await gql(
    'query($team: ID!, $name: String!) { workflowStates(filter: { team: { id: { eq: $team } }, name: { eqIgnoreCase: $name } }) { nodes { id name } } }',
    { team: teamId, name },
  );
  const [found] = nodes(data, 'workflowStates');
  if (!found) throw new Error(`no state "${name}" on team ${TEAM_KEY}`);
  return found.id;
}

async function labels(gql: Gql, names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const data = await gql('query($name: String!) { issueLabels(filter: { name: { eqIgnoreCase: $name } }) { nodes { id name } } }', { name });
    const found = nodes(data, 'issueLabels');
    // Two labels of one name (a team's and the workspace's) would make the write a guess.
    if (found.length !== 1) throw new Error(`label "${name}" matches ${found.length} labels, not one; nothing written`);
    ids.push(found[0].id);
  }
  return ids;
}

const PROJECT_FIELDS = 'id name url content updatedAt';

async function project(gql: Gql, ref: string): Promise<Project> {
  if (UUID.test(ref)) {
    const data = await gql(`query($id: String!) { project(id: $id) { ${PROJECT_FIELDS} } }`, { id: ref });
    if (!data.project) throw new Error(`no project ${ref}`);
    return data.project as Project;
  }
  const data = await gql(`query($name: String!) { projects(filter: { name: { eqIgnoreCase: $name } }) { nodes { ${PROJECT_FIELDS} } } }`, { name: ref });
  const found = nodes(data, 'projects') as unknown as Project[];
  if (found.length !== 1) throw new Error(`project "${ref}" matches ${found.length} projects, not one; nothing written`);
  return found[0];
}

async function milestone(gql: Gql, projectId: string, name: string): Promise<string> {
  const data = await gql('query($id: String!) { project(id: $id) { projectMilestones { nodes { id name } } } }', { id: projectId });
  const all = nodes((data.project ?? {}) as Record<string, unknown>, 'projectMilestones');
  const found = all.filter((m) => m.name?.toLowerCase() === name.toLowerCase());
  if (found.length !== 1) throw new Error(`milestone "${name}" matches ${found.length} milestones in that project, not one; nothing written`);
  return found[0].id;
}

function priority(value: string): number {
  const key = value.toLowerCase();
  if (!Object.hasOwn(PRIORITY, key)) throw new UsageError(`--priority is one of ${Object.keys(PRIORITY).join(', ')}`);
  return PRIORITY[key];
}

type Relation = { type: 'blocks' | 'related' | 'duplicate'; issueId: string; relatedIssueId: string };

// Resolved before any write. `self` is null on a create, filled in once the issue exists.
async function relations(gql: Gql, flags: Flags): Promise<((self: string) => Relation)[]> {
  const out: ((self: string) => Relation)[] = [];
  for (const flag of RELATION_FLAGS) {
    for (const ref of flags[flag] ?? []) {
      const other = (await issue(gql, ref)).id;
      if (flag === 'blocks') out.push((self) => ({ type: 'blocks', issueId: self, relatedIssueId: other }));
      else if (flag === 'blocked-by') out.push((self) => ({ type: 'blocks', issueId: other, relatedIssueId: self }));
      else if (flag === 'related') out.push((self) => ({ type: 'related', issueId: self, relatedIssueId: other }));
      else out.push((self) => ({ type: 'duplicate', issueId: self, relatedIssueId: other }));
    }
  }
  return out;
}

// Relations go last. Linear answers a relation that already exists with the existing one,
// and a refusal here leaves the field update above written: the error says which step failed.
async function relate(gql: Gql, self: string, pending: ((self: string) => Relation)[]): Promise<number> {
  for (const build of pending) {
    await gql('mutation($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success } }', { input: build(self) });
  }
  return pending.length;
}

// Every relation between two issues, whichever side holds it. None is an error: the caller
// believed a gate existed, and a silent no-op would leave that belief standing.
async function relationIds(gql: Gql, self: Issue, flags: Flags): Promise<string[]> {
  const refs = flags.unrelate ?? [];
  if (!refs.length) return [];
  const data = await gql(
    'query($id: String!) { issue(id: $id) { relations { nodes { id relatedIssue { id } } } inverseRelations { nodes { id issue { id } } } } }',
    { id: self.id },
  );
  const held = (data.issue ?? {}) as Record<string, unknown>;
  const pairs = [
    ...(nodes(held, 'relations') as unknown as { id: string; relatedIssue: { id: string } }[]).map((r) => ({ id: r.id, other: r.relatedIssue.id })),
    ...(nodes(held, 'inverseRelations') as unknown as { id: string; issue: { id: string } }[]).map((r) => ({ id: r.id, other: r.issue.id })),
  ];
  const ids: string[] = [];
  for (const ref of refs) {
    const other = (await issue(gql, ref)).id;
    const found = pairs.filter((p) => p.other === other).map((p) => p.id);
    if (!found.length) throw new Error(`no relation between ${self.identifier} and ${ref}; nothing written`);
    ids.push(...found);
  }
  return ids;
}

// The fields `issue create` and `issue update` share. `none` clears a project, milestone or parent.
async function issueInput(gql: Gql, deps: Deps, flags: Flags, teamId: string, currentProject?: string): Promise<Record<string, unknown>> {
  const input: Record<string, unknown> = {};
  const title = one(flags, 'title');
  if (title !== undefined) input.title = title;
  const descriptionFile = one(flags, 'description-file');
  if (descriptionFile !== undefined) input.description = deps.read(descriptionFile);
  const stateName = one(flags, 'state');
  if (stateName !== undefined) input.stateId = await state(gql, teamId, stateName);
  const priorityName = one(flags, 'priority');
  if (priorityName !== undefined) input.priority = priority(priorityName);
  let projectId = currentProject;
  const projectRef = one(flags, 'project');
  if (projectRef !== undefined) {
    projectId = projectRef === 'none' ? undefined : (await project(gql, projectRef)).id;
    input.projectId = projectId ?? null;
  }
  const milestoneName = one(flags, 'milestone');
  if (milestoneName !== undefined) {
    if (milestoneName === 'none') input.projectMilestoneId = null;
    else input.projectMilestoneId = await milestone(gql, need(projectId, 'a project (--project, or the issue\'s own) for --milestone'), milestoneName);
  }
  const parent = one(flags, 'parent');
  if (parent !== undefined) input.parentId = parent === 'none' ? null : (await issue(gql, parent)).id;
  return input;
}

const SHARED = ['title', 'description-file', 'state', 'priority', 'project', 'milestone', 'parent', 'blocks', 'blocked-by', 'related'];

async function issueCreate(deps: Deps, flags: Flags): Promise<unknown> {
  known(flags, [...SHARED, 'label']);
  need(one(flags, 'title'), '--title');
  const teamId = await team(deps.gql);
  const input = await issueInput(deps.gql, deps, flags, teamId);
  if (flags.label) input.labelIds = await labels(deps.gql, flags.label);
  const pending = await relations(deps.gql, flags);
  const data = await deps.gql('mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }', {
    input: { ...input, teamId },
  });
  const created = (data.issueCreate as { issue: { id: string; identifier: string; url: string } }).issue;
  const related = await relate(deps.gql, created.id, pending);
  return { created: created.identifier, url: created.url, id: created.id, relations: related };
}

async function issueUpdate(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, [...SHARED, 'duplicate-of', 'unrelate', 'add-label', 'remove-label', 'replace-old-file', 'replace-new-file']);
  const current = await issue(deps.gql, ref);
  const withProject = (await deps.gql('query($id: String!) { issue(id: $id) { project { id } } }', { id: current.id })).issue as { project: { id: string } | null } | null;
  const input = await issueInput(deps.gql, deps, flags, current.team.id, withProject?.project?.id);
  const patched = replacePairs(deps, flags, current.description ?? '', `${current.identifier} description`);
  if (patched !== undefined) {
    if (input.description !== undefined) throw new UsageError('--description-file and --replace-*-file are two ways to write one field; give one');
    input.description = patched;
  }
  if (flags['add-label']) input.addedLabelIds = await labels(deps.gql, flags['add-label']);
  if (flags['remove-label']) input.removedLabelIds = await labels(deps.gql, flags['remove-label']);
  const pending = await relations(deps.gql, flags);
  const dropping = await relationIds(deps.gql, current, flags);
  if (!Object.keys(input).length && !pending.length && !dropping.length) throw new UsageError('issue update: nothing to change');
  if (Object.keys(input).length) {
    await deps.gql('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }', { id: current.id, input });
  }
  for (const id of dropping) await deps.gql('mutation($id: String!) { issueRelationDelete(id: $id) { success } }', { id });
  const related = await relate(deps.gql, current.id, pending);
  return { updated: current.identifier, url: current.url, fields: Object.keys(input), relations: related, unrelated: dropping.length };
}

async function comment(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, ['body-file', 'reply-to']);
  const body = deps.read(need(one(flags, 'body-file'), '--body-file'));
  if (!body.trim()) throw new UsageError('the comment body is empty');
  const target = await issue(deps.gql, ref);
  const replyTo = one(flags, 'reply-to');
  const data = await deps.gql('mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url } } }', {
    input: { issueId: target.id, body, ...(replyTo ? { parentId: replyTo } : {}) },
  });
  const created = (data.commentCreate as { comment: { id: string; url: string } }).comment;
  return { commented: target.identifier, id: created.id, url: created.url };
}

async function projectStatus(gql: Gql, name: string): Promise<string> {
  const statuses = nodes(await gql('query { projectStatuses { nodes { id name } } }', {}), 'projectStatuses');
  const status = statuses.find((s) => s.name?.toLowerCase() === name.toLowerCase());
  if (!status) throw new Error(`no project status "${name}"; nothing written`);
  return status.id;
}

async function projectUpdate(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, ['content-file', 'replace-old-file', 'replace-new-file', 'if-updated-at', 'summary', 'status']);
  const current = await project(deps.gql, ref);
  // /dispatch's re-read rule: the page is written only if it has not moved since the read
  // the new text was built from.
  const expected = one(flags, 'if-updated-at');
  if (expected !== undefined && new Date(expected).getTime() !== new Date(current.updatedAt).getTime()) {
    throw new Error(`project "${current.name}" moved: updatedAt is ${current.updatedAt}, not ${expected}; nothing written`);
  }
  const contentFile = one(flags, 'content-file');
  const patched = replacePairs(deps, flags, current.content ?? '', `project "${current.name}"`);
  const summary = one(flags, 'summary');
  if (contentFile !== undefined && patched !== undefined) throw new UsageError('project update takes --content-file or --replace-*-file pairs, not both');
  const content = contentFile !== undefined ? deps.read(contentFile) : patched;
  const statusName = one(flags, 'status');
  if (content === undefined && summary === undefined && statusName === undefined) throw new UsageError('project update: nothing to change');
  const statusId = statusName === undefined ? undefined : await projectStatus(deps.gql, statusName);
  const data = await deps.gql('mutation($id: String!, $input: ProjectUpdateInput!) { projectUpdate(id: $id, input: $input) { success project { updatedAt } } }', {
    id: current.id,
    // `description` is Linear's name for the one-line summary under the project's title.
    input: { ...(content !== undefined ? { content } : {}), ...(summary !== undefined ? { description: summary } : {}), ...(statusId !== undefined ? { statusId } : {}) },
  });
  const after = (data.projectUpdate as { project: { updatedAt: string } }).project;
  return { updated: current.name, url: current.url, updatedAt: after.updatedAt };
}

async function projectPost(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, ['body-file', 'health']);
  const body = deps.read(need(one(flags, 'body-file'), '--body-file'));
  if (!body.trim()) throw new UsageError('the update body is empty');
  const health = one(flags, 'health');
  if (health !== undefined && !HEALTH.includes(health)) throw new UsageError(`--health is one of ${HEALTH.join(', ')}`);
  const current = await project(deps.gql, ref);
  const data = await deps.gql('mutation($input: ProjectUpdateCreateInput!) { projectUpdateCreate(input: $input) { success projectUpdate { id url } } }', {
    input: { projectId: current.id, body, ...(health ? { health } : {}) },
  });
  const created = (data.projectUpdateCreate as { projectUpdate: { id: string; url: string } }).projectUpdate;
  return { posted: current.name, id: created.id, url: created.url };
}

// A new project (CUL-3316). `create` refuses a name already in use: two projects of one name
// would make every later `project <name>` command on either of them a refusal.
async function projectCreate(deps: Deps, flags: Flags): Promise<unknown> {
  known(flags, ['name', 'icon', 'summary', 'content-file', 'status', 'priority']);
  const name = need(one(flags, 'name'), '--name');
  const icon = need(one(flags, 'icon'), '--icon');
  if (!/^:[a-z0-9_+-]+:$/.test(icon)) throw new UsageError('--icon is an emoji shortcode, such as :books:');
  const summary = one(flags, 'summary');
  const contentFile = one(flags, 'content-file');
  const priorityName = one(flags, 'priority');
  const statusName = one(flags, 'status') ?? 'Planned';
  const input: Record<string, unknown> = { name, icon };
  if (summary !== undefined) input.description = summary;
  if (contentFile !== undefined) input.content = deps.read(contentFile);
  if (priorityName !== undefined) input.priority = priority(priorityName);
  const taken = nodes(await deps.gql('query($name: String!) { projects(filter: { name: { eqIgnoreCase: $name } }) { nodes { id name } } }', { name }), 'projects');
  if (taken.length) throw new Error(`a project named "${name}" exists; nothing written`);
  input.statusId = await projectStatus(deps.gql, statusName);
  input.teamIds = [await team(deps.gql)];
  const data = await deps.gql('mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { id name url } } }', { input });
  const created = (data.projectCreate as { project: { id: string; name: string; url: string } }).project;
  return { created: created.name, id: created.id, url: created.url };
}

async function projectMilestone(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, ['name', 'description-file']);
  const name = need(one(flags, 'name'), '--name');
  const descriptionFile = one(flags, 'description-file');
  const description = descriptionFile === undefined ? undefined : deps.read(descriptionFile);
  const current = await project(deps.gql, ref);
  const data = await deps.gql('query($id: String!) { project(id: $id) { projectMilestones { nodes { id name sortOrder } } } }', { id: current.id });
  const all = nodes((data.project ?? {}) as Record<string, unknown>, 'projectMilestones') as (Node & { sortOrder?: number })[];
  if (all.some((m) => m.name?.toLowerCase() === name.toLowerCase())) throw new Error(`milestone "${name}" exists on ${current.name}; nothing written`);
  const sortOrder = Math.max(0, ...all.map((m) => m.sortOrder ?? 0)) + 1000;
  const made = await deps.gql('mutation($input: ProjectMilestoneCreateInput!) { projectMilestoneCreate(input: $input) { success projectMilestone { id } } }', {
    input: { projectId: current.id, name, sortOrder, ...(description === undefined ? {} : { description }) },
  });
  return { milestone: name, project: current.name, id: (made.projectMilestoneCreate as { projectMilestone: { id: string } }).projectMilestone.id };
}

async function projectLink(deps: Deps, ref: string, flags: Flags): Promise<unknown> {
  known(flags, ['label', 'url']);
  const label = need(one(flags, 'label'), '--label');
  const url = need(one(flags, 'url'), '--url');
  if (!url.startsWith('https://')) throw new UsageError('--url starts with https://');
  const current = await project(deps.gql, ref);
  await deps.gql('mutation($input: EntityExternalLinkCreateInput!) { entityExternalLinkCreate(input: $input) { success } }', {
    input: { projectId: current.id, label, url },
  });
  return { linked: current.name, url };
}

// ---- the batch (CUL-3355) ------------------------------------------------------------
// A grooming run moves many issues at once, so it needs what one command per issue cannot
// give: every name resolved before the first write, and a file that puts it all back. The
// undo file is written BEFORE the first mutation and is itself a batch, so undoing is the
// same command. A run that broke is finished with `--resume yes` and the SAME undo file: the
// file keeps the board as it was before the first write, an issue already as asked is left
// alone, and a comment the fault swallowed is posted, because the comment is the record a
// grooming run is later judged on.

export type BatchItem = {
  id: string;
  state?: string;
  addLabels?: string[];
  removeLabels?: string[];
  project?: string | null; // a name, or null for no project (which clears the milestone too)
  milestone?: string | null; // a name inside the item's project
  duplicateOf?: string;
  relations?: { with: string; are: Pair[] }; // an undo's: the links between the two, exactly
  comment?: string;
};
type Pair = { type: string; from: 'self' | 'other' };

const BATCH_KEYS = ['id', 'state', 'addLabels', 'removeLabels', 'project', 'milestone', 'duplicateOf', 'relations', 'comment'];
const lower = (s: string) => s.toLowerCase();

type Before = {
  id: string;
  identifier: string;
  team: { id: string };
  state: { name: string };
  labels: { nodes: { name: string }[] };
  project: { id: string; name: string } | null;
  projectMilestone: { name: string } | null;
  pairs?: Pair[]; // with the issue this one duplicates
};

const BEFORE = 'query($id: String!) { issue(id: $id) { id identifier team { id } state { name } labels(first: 50) { nodes { name } } project { id name } projectMilestone { name } } }';

function parseBatch(text: string): BatchItem[] {
  const items = JSON.parse(text) as BatchItem[];
  if (!Array.isArray(items)) throw new UsageError('the batch file is a JSON list');
  const seen = new Set<string>();
  for (const item of items) {
    if (!/^CUL-\d+$/.test(item?.id ?? '')) throw new UsageError(`not an issue id in the batch: ${JSON.stringify(item?.id)}`);
    if (seen.has(item.id)) throw new UsageError(`${item.id} is in the batch twice`);
    seen.add(item.id);
    const stray = Object.keys(item).filter((k) => !BATCH_KEYS.includes(k));
    if (stray.length) throw new UsageError(`${item.id}: unknown field ${stray.join(', ')}`);
  }
  return items;
}

/** What puts one issue back. null when nothing about it changes. */
export function undoOf(item: BatchItem, before: Before): BatchItem | null {
  const has = (name: string) => before.labels.nodes.some((l) => lower(l.name) === lower(name));
  const undo: BatchItem = { id: before.identifier };
  if (item.relations) throw new UsageError(`${item.id}: a batch that sets relations has no undo; pass it as an undo file`);
  // `duplicateOf` moves the state on Linear's side. An issue that is one already is untouched.
  const joins = !!item.duplicateOf && lower(before.state.name) !== 'duplicate';
  if ((item.state !== undefined && lower(item.state) !== lower(before.state.name)) || joins) undo.state = before.state.name;
  const added = (item.addLabels ?? []).filter((l) => !has(l));
  const removed = (item.removeLabels ?? []).filter(has);
  if (added.length) undo.removeLabels = added;
  if (removed.length) undo.addLabels = removed;
  const projectMoves = item.project !== undefined && lower(item.project ?? '') !== lower(before.project?.name ?? '');
  const milestoneMoves = item.milestone !== undefined && lower(item.milestone ?? '') !== lower(before.projectMilestone?.name ?? '');
  if (projectMoves) undo.project = before.project?.name ?? null;
  if ((projectMoves || milestoneMoves) && (before.projectMilestone || milestoneMoves)) undo.milestone = before.projectMilestone?.name ?? null;
  if (joins) undo.relations = { with: item.duplicateOf as string, are: before.pairs ?? [] };
  return Object.keys(undo).length > 1 ? undo : null;
}

/** The links between two issues, whichever side holds each. */
async function pairOf(gql: Gql, self: string, other: string): Promise<(Pair & { id: string })[]> {
  const data = await gql('query($id: String!) { issue(id: $id) { relations(first: 100) { nodes { id type relatedIssue { id } } } inverseRelations(first: 100) { nodes { id type issue { id } } } } }', { id: self });
  const held = (data.issue ?? {}) as Record<string, unknown>;
  return [
    ...(nodes(held, 'relations') as unknown as { id: string; type: string; relatedIssue: { id: string } }[]).filter((r) => r.relatedIssue.id === other).map((r) => ({ id: r.id, type: r.type, from: 'self' as const })),
    ...(nodes(held, 'inverseRelations') as unknown as { id: string; type: string; issue: { id: string } }[]).filter((r) => r.issue.id === other).map((r) => ({ id: r.id, type: r.type, from: 'other' as const })),
  ];
}

async function issueBatch(deps: Deps, flags: Flags): Promise<unknown> {
  known(flags, ['file', 'undo-file', 'is-undo', 'resume']);
  const items = parseBatch(deps.read(need(one(flags, 'file'), '--file')));
  const isUndo = one(flags, 'is-undo') === 'yes';
  const undoFile = isUndo ? undefined : need(one(flags, 'undo-file'), '--undo-file');
  if (undoFile !== undefined && !deps.write) throw new Error('this shell cannot write the undo file; nothing written');
  const resumed = one(flags, 'resume') === 'yes' && undoFile !== undefined ? new Set(parseBatch(deps.read(undoFile)).map((i) => i.id)) : null;

  const { gql } = deps;
  const before = new Map<string, Before>();
  for (const item of items) {
    const found = (await gql(BEFORE, { id: item.id })).issue as Before | null;
    if (!found) throw new Error(`no issue ${item.id}; nothing written`);
    before.set(item.id, found);
  }
  const teamId = await team(gql);
  const cache = new Map<string, string>();
  const once = async (key: string, find: () => Promise<string>): Promise<string> => {
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const id = await find();
    cache.set(key, id);
    return id;
  };
  const inputs = new Map<string, Record<string, unknown>>();
  const undo: BatchItem[] = [];
  for (const item of items) {
    const b = before.get(item.id) as Before;
    const input: Record<string, unknown> = {};
    const label = (name: string) => once(`label ${lower(name)}`, async () => (await labels(gql, [name]))[0]);
    const has = (name: string) => b.labels.nodes.some((l) => lower(l.name) === lower(name));
    if (item.state !== undefined && lower(item.state) !== lower(b.state.name)) input.stateId = await once(`state ${lower(item.state)}`, () => state(gql, teamId, item.state as string));
    const add = (item.addLabels ?? []).filter((l) => !has(l));
    const drop = (item.removeLabels ?? []).filter(has);
    if (add.length) input.addedLabelIds = await Promise.all(add.map(label));
    if (drop.length) input.removedLabelIds = await Promise.all(drop.map(label));
    let projectId = b.project?.id;
    if (item.project !== undefined && lower(item.project ?? '') !== lower(b.project?.name ?? '')) {
      projectId = item.project === null ? undefined : await once(`project ${lower(item.project)}`, async () => (await project(gql, item.project as string)).id);
      input.projectId = projectId ?? null;
    }
    if (item.milestone !== undefined && lower(item.milestone ?? '') !== lower(b.projectMilestone?.name ?? '')) {
      const name = item.milestone;
      const inProject = projectId;
      if (name === null) input.projectMilestoneId = null;
      else input.projectMilestoneId = await once(`milestone ${inProject} ${lower(name)}`, () => milestone(gql, need(inProject, `${item.id}: a project for milestone "${name}"`), name));
    }
    const other = item.duplicateOf ?? item.relations?.with;
    if (other) {
      const otherId = await once(`issue ${other}`, async () => (await issue(gql, other)).id);
      if (item.duplicateOf) b.pairs = (await pairOf(gql, b.id, otherId)).map(({ type, from }) => ({ type, from }));
    }
    inputs.set(item.id, input);
    const back = isUndo ? null : undoOf(item, b);
    if (back) undo.push(back);
  }
  if (undoFile !== undefined && !resumed) deps.write?.(undoFile, `${JSON.stringify(undo, null, 1)}\n`);
  // Everything the first run meant to change is in its undo file, reached or not.
  // One that is not there was changed by a person since: it is named and left alone.
  const strangers = new Set(resumed ? undo.filter((u) => !resumed.has(u.id)).map((u) => u.id) : []);

  // One fault does not stop the rest: each failure is named, and a rerun picks up only those.
  const failed: { id: string; error: string }[] = [];
  let changed = 0;
  let repaired = 0;
  for (const item of items) {
    const b = before.get(item.id) as Before;
    const input = inputs.get(item.id) as Record<string, unknown>;
    const alreadyDuplicate = !!item.duplicateOf && lower(b.state.name) === 'duplicate';
    const say = async () => {
      if (item.comment?.trim()) await gql('mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }', { input: { issueId: b.id, body: item.comment } });
    };
    const asAsked = !Object.keys(input).length && !(item.duplicateOf && !alreadyDuplicate) && !item.relations;
    try {
      if (strangers.has(item.id)) throw new Error('changed since the first run, so its undo file could not put it back; left alone');
      if (asAsked) {
        // The first run moved it. If its comment never landed, the move has no record.
        if (!resumed?.has(item.id) || !item.comment?.trim()) continue;
        const data = await gql('query($id: String!) { issue(id: $id) { comments(first: 250) { nodes { body } } } }', { id: b.id });
        const said = nodes(data.issue as Record<string, unknown>, 'comments') as unknown as { body: string }[];
        if (said.some((c) => c.body.trim() === item.comment?.trim())) continue;
        await say();
        repaired += 1;
        continue;
      }
      if (item.relations) {
        const { with: other, are } = item.relations;
        const otherId = cache.get(`issue ${other}`) as string;
        const now = await pairOf(gql, b.id, otherId);
        const same = (x: Pair, y: Pair) => x.type === y.type && x.from === y.from;
        for (const r of now.filter((n) => !are.some((w) => same(w, n)))) await gql('mutation($id: String!) { issueRelationDelete(id: $id) { success } }', { id: r.id });
        for (const w of are.filter((x) => !now.some((n) => same(x, n)))) {
          await relate(gql, b.id, [(self) => (w.from === 'self' ? { type: w.type, issueId: self, relatedIssueId: otherId } : { type: w.type, issueId: otherId, relatedIssueId: self }) as Relation]);
        }
      }
      if (item.duplicateOf && !alreadyDuplicate) {
        const relatedIssueId = cache.get(`issue ${item.duplicateOf}`) as string;
        await relate(gql, b.id, [(self) => ({ type: 'duplicate', issueId: self, relatedIssueId })]);
      }
      if (Object.keys(input).length) {
        await gql('mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }', { id: b.id, input });
      }
      await say();
      changed += 1;
    } catch (error) {
      failed.push({ id: item.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { changed, unchanged: items.length - changed - repaired - failed.length, ...(repaired ? { commentsRepaired: repaired } : {}), failed, ...(undoFile === undefined ? {} : { undo: undoFile }) };
}

const COLOR = /^#[0-9a-f]{6}$/i;
const STATE_TYPES = ['backlog', 'unstarted', 'started', 'completed', 'canceled'];

async function stateCreate(deps: Deps, flags: Flags): Promise<unknown> {
  known(flags, ['name', 'type', 'color', 'description']);
  const name = need(one(flags, 'name'), '--name');
  const type = need(one(flags, 'type'), '--type');
  const color = need(one(flags, 'color'), '--color');
  if (!STATE_TYPES.includes(type)) throw new UsageError(`--type is one of ${STATE_TYPES.join(', ')}`);
  if (!COLOR.test(color)) throw new UsageError('--color is a hex color, such as #6b6f76');
  const teamId = await team(deps.gql);
  const all = nodes(await deps.gql('query($team: ID!) { workflowStates(filter: { team: { id: { eq: $team } } }) { nodes { id name } } }', { team: teamId }), 'workflowStates');
  if (all.some((s) => s.name?.toLowerCase() === name.toLowerCase())) throw new Error(`a state named "${name}" exists; nothing written`);
  const description = one(flags, 'description');
  await deps.gql('mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { success } }', { input: { teamId, name, type, color, ...(description ? { description } : {}) } });
  return { state: name, type };
}

async function labelCreate(deps: Deps, flags: Flags): Promise<unknown> {
  known(flags, ['name', 'color', 'description']);
  const name = need(one(flags, 'name'), '--name');
  const color = need(one(flags, 'color'), '--color');
  if (!COLOR.test(color)) throw new UsageError('--color is a hex color, such as #6b6f76');
  const taken = nodes(await deps.gql('query($name: String!) { issueLabels(filter: { name: { eqIgnoreCase: $name } }) { nodes { id name } } }', { name }), 'issueLabels');
  if (taken.length) throw new Error(`a label named "${name}" exists; nothing written`);
  const description = one(flags, 'description');
  await deps.gql('mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }', { input: { name, color, teamId: await team(deps.gql), ...(description ? { description } : {}) } });
  return { label: name };
}

// Linear closes an untouched issue by itself after N months, safety work included, so the
// team turns it off and the pass decides instead (CUL-3355).
async function teamAutoClose(deps: Deps, value: string, flags: Flags): Promise<unknown> {
  known(flags, []);
  const months = value === 'off' ? null : Number(value);
  if (months !== null && ![1, 3, 6, 9, 12].includes(months)) throw new UsageError('team auto-close takes off, 1, 3, 6, 9 or 12');
  await deps.gql('mutation($id: String!, $input: TeamUpdateInput!) { teamUpdate(id: $id, input: $input) { success } }', { id: await team(deps.gql), input: { autoClosePeriod: months } });
  return { autoClose: months ?? 'off' };
}

export async function run(argv: string[], deps: Deps): Promise<unknown> {
  const { positional, flags } = parseArgs(argv);
  // Stdin can be read once; a second `-` would read as empty.
  if (Object.entries(flags).filter(([name]) => name.endsWith('-file')).flatMap(([, values]) => values).filter((v) => v === '-').length > 1) {
    throw new UsageError('only one file may be `-` (stdin) per command');
  }
  const [command, second, third] = positional;
  if (command === 'whoami') {
    known(flags, []);
    return (await deps.gql('query { viewer { name } organization { urlKey } }', {})) as unknown;
  }
  if (command === 'issue' && second === 'get') {
    known(flags, []);
    const data = await deps.gql(`query($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id: need(third, 'an issue id') });
    if (!data.issue) throw new Error(`no issue ${third}`);
    return data.issue;
  }
  if (command === 'issue' && second === 'create') return issueCreate(deps, flags);
  if (command === 'issue' && second === 'update') return issueUpdate(deps, need(third, 'an issue id'), flags);
  if (command === 'issue' && second === 'batch') return issueBatch(deps, flags);
  if (command === 'state' && second === 'create') return stateCreate(deps, flags);
  if (command === 'label' && second === 'create') return labelCreate(deps, flags);
  if (command === 'team' && second === 'auto-close') return teamAutoClose(deps, need(third, 'off, or a number of months'), flags);
  if (command === 'comment') return comment(deps, need(second, 'an issue id'), flags);
  if (command === 'comment-delete') {
    known(flags, []);
    const id = need(second, 'a comment id');
    await deps.gql('mutation($id: String!) { commentDelete(id: $id) { success } }', { id });
    return { deleted: id };
  }
  if (command === 'project' && second === 'create') return projectCreate(deps, flags);
  if (command === 'project' && second === 'milestone') return projectMilestone(deps, need(third, 'a project name or id'), flags);
  if (command === 'project' && second === 'link') return projectLink(deps, need(third, 'a project name or id'), flags);
  if (command === 'project' && second === 'update') return projectUpdate(deps, need(third, 'a project name or id'), flags);
  if (command === 'project' && second === 'post') return projectPost(deps, need(third, 'a project name or id'), flags);
  throw new UsageError(command ? `unknown command: ${positional.slice(0, 2).join(' ')}` : 'no command');
}
