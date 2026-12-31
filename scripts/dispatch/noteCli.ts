// The daily note's reads and its one post (CUL-3387). note.ts holds every rule.
//
//   node --experimental-strip-types --no-warnings scripts/dispatch/noteCli.ts [--post]
//
// Without `--post` it prints the note and writes nothing. With it, the note goes up as one comment
// on the standing issue, once a day however often it runs. The last line is always `Phone: …`,
// which the scheduled session sends as it stands; `Phone: none` is nothing to send. Exit 1 when no
// note went up, and then the line says why: a note that fails must never be silent.
//
// Merges are read from main's own history, not GitHub's API: a scheduled session with no
// repository attached can clone this one, and may be refused the API.

import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

import { gql } from '../linear/transport.ts';
import { DEVICE_ISSUE, NOTE_ISSUE, deviceFrom, failedLine, lastNote, mergesFrom, namedIn, paceFrom, phoneLine, postedToday, renderNote, type Ask, type Device, type Find, type Merge, type Ready, type Unread } from './note.ts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const LINEAR = path.join(ROOT, 'scripts/linear/linear.sh');

function run(cmd: string, args: string[], input?: string): string {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', input, maxBuffer: 1 << 28, timeout: 180_000 });
  if (r.error || r.status !== 0) throw new Error(`${path.basename(cmd)} ${args[0]}: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 160)}`);
  return r.stdout;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 160);

// One part that cannot be read never takes the others with it.
async function part<T extends object>(read: () => T | Promise<T>): Promise<T | Unread> {
  try {
    return await read();
  } catch (e) {
    return { unread: why(e) };
  }
}

function merges(): Merge[] {
  const shallow = run('git', ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  run('git', ['fetch', '--quiet', ...(shallow ? ['--unshallow'] : []), 'origin', '+refs/heads/main:refs/remotes/origin/main']);
  return mergesFrom(run('git', ['-c', 'core.quotePath=false', 'log', '--first-parent', '--diff-merges=first-parent', '--format=%x1e%cI%x1f%s', '--name-only', 'refs/remotes/origin/main']));
}

function repoName(): string {
  const m = /([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(run('git', ['remote', 'get-url', 'origin']).trim());
  if (!m) throw new Error('origin names no repository');
  return m[1];
}

// A pull request from a fork is anyone's, and is not put in front of the PM as ready.
function ready(repo: string): Ready[] {
  type Raw = { number: number; title: string; draft: boolean; updated_at: string; head: { repo: { full_name: string } | null } };
  const out: Raw[] = [];
  for (let page = 1; ; page += 1) {
    const got = JSON.parse(run('gh', ['api', `repos/${repo}/pulls?state=open&per_page=100&page=${page}`])) as Raw[];
    out.push(...got);
    if (got.length < 100) break;
  }
  return out.filter((p) => !p.draft && p.head.repo?.full_name === repo).map((p) => ({ pr: p.number, title: p.title, movedAt: p.updated_at }));
}

const ASKS = `query($after: String) { issues(first: 100, after: $after, filter: { team: { key: { eq: "CUL" } }, labels: { name: { eq: "Waiting on PM" } }, state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) {
  pageInfo { hasNextPage endCursor }
  nodes { identifier title createdAt priority labels(first: 20) { nodes { name } } project { status { type } } } } }`;
type RawAsk = { identifier: string; title: string; createdAt: string; priority: number; labels: { nodes: { name: string }[] }; project: { status: { type: string } } | null };

async function asks(): Promise<Ask[]> {
  const out: Ask[] = [];
  let after: string | null = null;
  for (;;) {
    const page = (await gql(ASKS, { after })).issues as { nodes: RawAsk[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
    out.push(...page.nodes.map((n) => ({
      id: n.identifier, title: n.title, createdAt: n.createdAt, priority: n.priority, labels: n.labels.nodes.map((l) => l.name),
      projectStarted: n.project ? !['backlog', 'planned'].includes(n.project.status.type) : undefined,
    })));
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

// Every find that could be started, however old, and every one filed inside the window on pace.
const FINDS = `query($after: String, $filed: DateTimeOrDuration!) { issues(first: 100, after: $after, filter: { team: { key: { eq: "CUL" } }, or: [{ state: { type: { eq: "unstarted" } } }, { createdAt: { gt: $filed } }] }) {
  pageInfo { hasNextPage endCursor }
  nodes { identifier title description createdAt completedAt state { type } labels(first: 20) { nodes { name } } projectMilestone { name } stateHistory(last: 1) { nodes { startedAt } } } } }`;
type RawFind = { identifier: string; title: string; description: string | null; createdAt: string; completedAt: string | null; state: { type: string }; labels: { nodes: { name: string }[] }; projectMilestone: { name: string } | null; stateHistory: { nodes: { startedAt: string }[] } };

async function finds(now: string): Promise<Find[]> {
  const out: Find[] = [];
  let after: string | null = null;
  for (;;) {
    const page = (await gql(FINDS, { after, filed: paceFrom(now) })).issues as { nodes: RawFind[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
    out.push(...page.nodes.map((n) => ({
      id: n.identifier, title: n.title, description: n.description ?? '', labels: n.labels.nodes.map((l) => l.name), milestone: n.projectMilestone?.name,
      createdAt: n.createdAt, completedAt: n.completedAt, stateType: n.state.type, since: n.stateHistory.nodes[0]?.startedAt ?? n.createdAt,
    })));
    if (!page.pageInfo.hasNextPage) return out;
    after = page.pageInfo.endCursor;
  }
}

// Linear gives the newest comments first.
async function comments(id: string): Promise<{ description: string; comments: { body: string; createdAt: string }[] }> {
  const data = await gql('query($id: String!) { issue(id: $id) { description comments(first: 100) { nodes { body createdAt } } } }', { id });
  const issue = data.issue as { description: string | null; comments: { nodes: { body: string; createdAt: string }[] } } | null;
  if (!issue) throw new Error(`${id} was not found`);
  return { description: issue.description ?? '', comments: issue.comments.nodes };
}

async function device(): Promise<Device> {
  const d = await comments(DEVICE_ISSUE);
  return deviceFrom(d.description, d.comments.map((c) => c.body));
}

async function main(post: boolean): Promise<void> {
  const now = new Date().toISOString();
  const notes = (await comments(NOTE_ISSUE)).comments;
  const last = lastNote(notes);
  if (post && postedToday({ now, last })) {
    console.log(`Today's note is already on ${NOTE_ISSUE}.\nPhone: none`);
    return;
  }
  const repo = repoName();
  const facts = { now, last, repo, merges: await part(merges), asks: await part(asks), ready: await part(() => ready(repo)), device: await part(device), finds: await part(() => finds(now)), named: namedIn(notes) };
  const text = renderNote(facts);
  console.log(text);
  if (post) run(LINEAR, ['comment', NOTE_ISSUE, '--body-file', '-'], text);
  console.log(`\nPhone: ${phoneLine(facts)}`);
}

main(process.argv.includes('--post')).catch((e: unknown) => {
  console.log(`\nPhone: ${failedLine(why(e))}`);
  process.exitCode = 1;
});
