// Reads the board from Linear into the shapes board.ts and decide.ts take (CUL-3355). Reads
// only: every write is `scripts/linear/linear.sh`.

import { gql } from '../linear/transport.ts';
import type { Issue } from './board.ts';
import type { MarkedComment } from './decide.ts';
import { isReversed, type TeamCallFact } from './digest.ts';

type Page<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
type RawIssue = Omit<Issue, 'id' | 'labels' | 'project' | 'projectState' | 'milestone' | 'description'> & {
  identifier: string;
  description: string | null;
  labels: { nodes: { name: string }[] };
  project: { name: string; status: { type: string } } | null;
  projectMilestone: { name: string } | null;
};

// Linear refuses a query it scores as too complex, so pages are kept to 100.
async function pages<T>(query: string, key: string, variables: Record<string, unknown> = {}): Promise<T[]> {
  const out: T[] = [];
  let after: string | null = null;
  for (;;) {
    const page = (await gql(query, { ...variables, after }))[key] as Page<T>;
    out.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

const ISSUES = `query($after: String) { issues(first: 100, after: $after, includeArchived: true, filter: { team: { key: { eq: "CUL" } } }) {
  pageInfo { hasNextPage endCursor }
  nodes { identifier title description priority createdAt updatedAt completedAt canceledAt state { name type } labels(first: 20) { nodes { name } } project { name status { type } } projectMilestone { name } } } }`;

export async function pullIssues(): Promise<Issue[]> {
  const raw = await pages<RawIssue>(ISSUES, 'issues');
  return raw.map(({ identifier, labels, project, projectMilestone, description, ...rest }) => ({
    ...rest,
    id: identifier,
    description: description ?? '',
    labels: labels.nodes.map((l) => l.name),
    project: project?.name ?? null,
    projectState: project?.status.type ?? null,
    milestone: projectMilestone?.name ?? null,
  }));
}

const MARKS = `query($after: String) { comments(first: 50, after: $after, filter: { body: { startsWith: "**Groomed \u00b7" } }) {
  pageInfo { hasNextPage endCursor }
  nodes { body createdAt issue { identifier state { name type } labels(first: 20) { nodes { name } } projectMilestone { name } comments(first: 50) { nodes { body createdAt } } } } } }`;

export async function pullMarks(): Promise<MarkedComment[]> {
  type Raw = { body: string; createdAt: string; issue: { identifier: string; state: Issue['state']; labels: { nodes: { name: string }[] }; projectMilestone: { name: string } | null; comments: { nodes: { body: string; createdAt: string }[] } } | null };
  const raw = await pages<Raw>(MARKS, 'comments');
  return raw.flatMap((c) =>
    c.issue
      ? [{
          id: c.issue.identifier, body: c.body, at: c.createdAt,
          answered: isReversed({ at: c.createdAt, replies: c.issue.comments.nodes.filter((r) => !/^\s*\*\*(Claimed|Released)\*\*/.test(r.body)) }),
          issue: { state: c.issue.state, labels: c.issue.labels.nodes.map((l) => l.name), milestone: c.issue.projectMilestone?.name ?? null },
        }]
      : [],
  );
}

export async function pullComments(id: string): Promise<{ at: string; body: string }[]> {
  const data = await gql('query($id: String!) { issue(id: $id) { comments(first: 50) { nodes { createdAt body } } } }', { id });
  const found = data.issue as { comments: { nodes: { createdAt: string; body: string }[] } } | null;
  return (found?.comments.nodes ?? []).map((c) => ({ at: c.createdAt, body: c.body })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

const CALLS = `query($after: String, $since: DateTimeOrDuration!) { comments(first: 50, after: $after, filter: { body: { contains: "**Team call**" }, createdAt: { gt: $since } }) {
  pageInfo { hasNextPage endCursor }
  nodes { body createdAt issue { identifier labels(first: 20) { nodes { name } } comments(first: 50) { nodes { body createdAt } } } } } }`;

/** Every team call of the last four weeks, with what was said after it. */
export async function pullTeamCalls(now: string): Promise<TeamCallFact[]> {
  type Raw = { body: string; createdAt: string; issue: { identifier: string; labels: { nodes: { name: string }[] }; comments: { nodes: { body: string; createdAt: string }[] } } | null };
  const raw = await pages<Raw>(CALLS, 'comments', { since: new Date(Date.parse(now) - 28 * 86_400_000).toISOString() });
  return raw.flatMap((c) =>
    c.issue ? [{ issue: c.issue.identifier, body: c.body, at: c.createdAt, labels: c.issue.labels.nodes.map((l) => l.name), replies: c.issue.comments.nodes.filter((r) => Date.parse(r.createdAt) > Date.parse(c.createdAt)) }] : [],
  );
}
