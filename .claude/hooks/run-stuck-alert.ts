// The stuck session alert's shell (CUL-3229), wired in .claude/settings.json. The rules are
// in stuckAlert.ts; this file holds stdin, the session's state file and the Linear calls.
//
// It must never cost a session anything: every failure is caught, logged beside the state
// and exits 0, and it prints nothing the harness could read as a decision. Cloud only: at
// the PM's own terminal the prompt is already in front of them.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { gql } from '../../scripts/linear/transport.ts';
import { EMPTY, alertFor, bodyOf, mustSend, next, sessionName, titleOf, type Alert, type Payload, type State } from './stuckAlert.ts';

const LOCK_WAIT_MS = 8_000;
const LOCK_STALE_MS = 40_000; // past the hook's own timeout, so only a killed holder is robbed

const sleep = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Two tools can finish at once, and each would write over the other's state. */
function lock(dir: string): void {
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(dir);
      return;
    } catch {
      try {
        if (Date.now() - fs.statSync(dir).mtimeMs > LOCK_STALE_MS) fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        continue; // released between the two calls
      }
      if (Date.now() > until) throw new Error('the state stayed locked');
      sleep(50);
    }
  }
}

/** The first thing the session was asked, read from the head of its transcript. */
function firstPrompt(transcript: string): string {
  try {
    const fd = fs.openSync(transcript, 'r');
    const head = Buffer.alloc(512 * 1024);
    const size = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    for (const line of head.toString('utf8', 0, size).split('\n')) {
      if (!line.includes('"type":"user"')) continue;
      const content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.map((c: { text?: string }) => c.text ?? '').join('\n');
    }
  } catch {
    // No transcript to read: the branch names the session instead.
  }
  return '';
}

function nameOf(p: Payload): string {
  const git = spawnSync('git', ['branch', '--show-current'], { cwd: process.env.CLAUDE_PROJECT_DIR, encoding: 'utf8' });
  return sessionName(firstPrompt(String(p.transcript_path ?? '')), (git.stdout ?? '').trim());
}

function linkOf(): string | null {
  const id = process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
  return id ? `https://claude.ai/code/${id.replace(/^cse_/, 'session_')}` : null;
}

async function createIssue(title: string): Promise<string> {
  const found = await gql('{ teams(filter: { key: { eq: "CUL" } }) { nodes { id states(filter: { name: { eq: "Canceled" } }) { nodes { id } } } } }', {});
  const team = (found as { teams: { nodes: { id: string; states: { nodes: { id: string }[] } }[] } }).teams.nodes[0];
  const stateId = team?.states.nodes[0]?.id;
  if (!team || !stateId) throw new Error('no team CUL with a Canceled state');
  const made = await gql('mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id } } }', {
    input: { teamId: team.id, stateId, title, description: bodyOf(linkOf()) },
  });
  return (made as { issueCreate: { issue: { id: string } } }).issueCreate.issue.id;
}

/** Makes Linear hold exactly `alert`, and returns the state that says so. */
async function send(s: State, alert: Alert | null, name: string, save: (s: State) => void): Promise<State> {
  if (!alert) {
    if (s.issueId) await gql('mutation($id: String!) { issueDelete(id: $id) { success } }', { id: s.issueId });
    return { ...s, sent: null };
  }
  const title = titleOf(name, alert);
  let issueId = s.issueId;
  if (!issueId) {
    issueId = await createIssue(title);
    save({ ...s, issueId }); // before the reminder, so a failure there cannot make a second issue
  } else {
    if (!s.sent) await gql('mutation($id: String!) { issueUnarchive(id: $id) { success } }', { id: issueId });
    if (s.sent?.mark !== alert.mark) await gql('mutation($id: String!, $title: String!) { issueUpdate(id: $id, input: { title: $title }) { success } }', { id: issueId, title });
  }
  await gql('mutation($id: String!, $at: DateTime!) { issueReminder(id: $id, reminderAt: $at) { success } }', { id: issueId, at: new Date(alert.due).toISOString() });
  return { ...s, issueId, sent: { mark: alert.mark, due: alert.due } };
}

async function main(): Promise<void> {
  if (process.env.CLAUDE_CODE_REMOTE !== 'true') return;
  const dir = path.join(os.tmpdir(), 'stuck-alert');
  fs.mkdirSync(dir, { recursive: true });
  const log = (line: string): void => fs.appendFileSync(path.join(dir, 'log.txt'), `${new Date().toISOString()} ${line}\n`);
  let event = 'unread';
  try {
    const p = JSON.parse(fs.readFileSync(0, 'utf8')) as Payload;
    event = String(p.hook_event_name);
    const file = path.join(dir, `${String(p.session_id).replace(/[^\w-]/g, '')}.json`);
    const save = (s: State): void => fs.writeFileSync(file, JSON.stringify(s));
    lock(`${file}.lock`);
    try {
      const before: State = fs.existsSync(file) ? { ...EMPTY, ...(JSON.parse(fs.readFileSync(file, 'utf8')) as State) } : EMPTY;
      const now = Date.now();
      const s = next(before, p, now);
      save(s);
      const alert = alertFor(s, now);
      if (mustSend(s, alert)) {
        save(await send(s, alert, nameOf(p), save));
        log(`${event} ${String(p.tool_name ?? '')} → ${alert ? `${alert.headline.slice(0, 40)} due ${new Date(alert.due).toISOString()}` : 'cleared'}`);
      }
    } finally {
      fs.rmSync(`${file}.lock`, { recursive: true, force: true });
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    log(`${event} FAILED ${why}`);
    // This event's plain stdout is read by the session, so a broken alert is not a silent one.
    if (event === 'UserPromptSubmit') process.stdout.write(`The stuck session alert could not be set (${why.slice(0, 200)}). If this session freezes, nobody is told. Say so in your next message.`);
  }
}

void main();
