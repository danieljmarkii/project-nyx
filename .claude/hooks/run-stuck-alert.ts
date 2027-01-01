// The stuck session alert's shell (CUL-3229), wired in .claude/settings.json. The rules are
// in stuckAlert.ts; this file holds stdin, the session's state file and the Linear calls.
//
// It must never cost a session anything: every failure is caught, logged beside the state
// and exits 0, and it prints nothing the harness could read as a decision. Cloud only: at
// the PM's own terminal the prompt is already in front of them.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { gqlWithin } from '../../scripts/linear/transport.ts';
import { AGAIN_MS, EMPTY, alertFor, bodyOf, mustSend, next, sessionName, titleOf, type Alert, type Payload, type State } from './stuckAlert.ts';

// The settings file gives a hook 30 seconds, and a killed hook logs nothing, so the longest
// road ends inside that: a wait for another send, then two requests.
const REQUEST_S = 5;
const LOCK_WAIT_MS = 12_000;
const LAST_SEND_MS = 15_000; // no new send starts later than this into the run
const LOCK_STALE_MS = 35_000; // past the 30 seconds, so only a killed holder is robbed
const gql = gqlWithin(REQUEST_S);

const sleep = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException).code);

/** Two tools can finish at once, and each would write over the other's work. */
async function locked<T>(dir: string, work: () => T | Promise<T>): Promise<T> {
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(dir);
      break;
    } catch (e) {
      if (codeOf(e) !== 'EEXIST') throw e;
    }
    const since = fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs;
    if (since !== undefined && Date.now() - since > LOCK_STALE_MS) fs.rmSync(dir, { recursive: true, force: true });
    if (Date.now() > until) throw new Error(`${path.basename(dir)} stayed locked`);
    sleep(50);
  }
  try {
    return await work();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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

// One request, and safe to repeat (measured 2026-12-28): bringing back an issue that is not in
// the trash, and trashing one that is, both succeed. So a lost answer costs only a repeat.
const ARM = `mutation($id: String!, $at: DateTime!, $title: String!) {
  back: issueUnarchive(id: $id) { success }
  name: issueUpdate(id: $id, input: { title: $title }) { success }
  at: issueReminder(id: $id, reminderAt: $at) { success }
}`;
const CREATE = `mutation($input: IssueCreateInput!, $id: String!, $at: DateTime!) {
  made: issueCreate(input: $input) { issue { id } }
  at: issueReminder(id: $id, reminderAt: $at) { success }
}`;
const TRASH = 'mutation($id: String!) { issueDelete(id: $id) { success } }';
// Team Culprit and its Canceled state. Written down so that a prompt costs one request.
const TEAM_ID = '7d624e99-9819-4232-b53e-6f7306837df0';
const CANCELED_ID = '0edb7179-75a8-4f45-ad98-89e636539530';

async function send(id: string, alert: Alert | null, name: string): Promise<void> {
  const title = alert && titleOf(name, alert);
  const at = alert && new Date(alert.due).toISOString();
  try {
    await (alert ? gql(ARM, { id, at, title }) : gql(TRASH, { id }));
  } catch (e) {
    if (!/not found/i.test(String(e))) throw e;
    if (alert) await gql(CREATE, { id, at, input: { id, teamId: TEAM_ID, stateId: CANCELED_ID, title, description: bodyOf(linkOf()) } });
  }
}

function readState(file: string): State {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(file, 'utf8')) as State) };
  } catch {
    return EMPTY; // the first event, or a file cut short: start watching again
  }
}

function writeState(file: string, s: State): void {
  const part = `${file}.${process.pid}`;
  fs.writeFileSync(part, JSON.stringify(s));
  fs.renameSync(part, file);
}

const DIR = path.join(os.tmpdir(), 'stuck-alert');
const log = (line: string): void => {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(path.join(DIR, 'log.txt'), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // A full disk must not become the session's problem.
  }
};
const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const change = (file: string, f: (s: State) => State): Promise<State> =>
  locked(`${file}.lock`, () => {
    const s = f(readState(file));
    writeState(file, s);
    return s;
  });

const dueOf = (s: State): Alert | null | undefined => {
  const alert = alertFor(s, Date.now());
  return mustSend(s, alert) ? alert : undefined;
};

/** Sends what the state calls for until nothing is left to send. Throws when Linear does not answer. */
async function sendDue(file: string, name: string, began: number, event: string): Promise<void> {
  await locked(`${file}.send.lock`, async () => {
    // Read again after each send, so an event that landed meanwhile does not depend on its
    // own hook still waiting. Another hook may equally have sent this one's already.
    for (let failed = 0; ; ) {
      const s = readState(file);
      const alert = dueOf(s);
      if (alert === undefined || !s.issueId) return;
      if (Date.now() - began > LAST_SEND_MS) throw new Error('no time left to send');
      // Until Linear answers, what it holds is unknown. Saying so first means a lost answer
      // or a killed hook is sent again at the next event, never taken as an alert in place.
      await change(file, (latest) => ({ ...latest, sent: { mark: 'unknown', due: 0 } }));
      try {
        await send(s.issueId, alert, name);
      } catch (e) {
        failed += 1;
        if (failed > 1) throw e; // one more try now; past that, `again` below
        continue;
      }
      await change(file, (latest) => ({ ...latest, sent: alert && { mark: alert.mark, due: alert.due } }));
      log(`${event} → ${alert ? `${alert.headline.slice(0, 40)} due ${new Date(alert.due).toISOString()}` : 'cleared'}`);
    }
  });
}

// ---- a send that failed (CUL-3703) ------------------------------------------------------------
// A frozen session has no next event, so a prompt that opened while Linear was slow was told to
// nobody. The hook has 30 seconds; a process it leaves behind has as long as the machine.

const AGAIN = '--again';
const [verb, stateFile = '', sessionTitle = ''] = process.argv.slice(2);
// Set by the test alone: the waits in milliseconds, or `none`.
const waits = process.env.STUCK_ALERT_AGAIN_MS ? process.env.STUCK_ALERT_AGAIN_MS.split(',').map(Number).filter(Number.isFinite) : AGAIN_MS;

const isAlive = (pid: number): boolean => {
  try {
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
};
const pidIn = (file: string): number => {
  try {
    return Number(fs.readFileSync(file, 'utf8'));
  } catch {
    return 0;
  }
};

/** Leaves that process, one a session, named by the file that holds its id. Whether one is at work. */
async function leaveOne(file: string, name: string): Promise<boolean> {
  if (!waits.length) return false;
  const mine = `${file}.again`;
  return locked(`${mine}.lock`, () => {
    if (isAlive(pidIn(mine))) return true;
    const left = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(import.meta.dirname, 'run-stuck-alert.ts'), AGAIN, file, name], { detached: true, stdio: 'ignore' });
    left.on('error', (e) => log(`again NOT STARTED ${whyOf(e)}`));
    left.unref();
    if (!left.pid) return false;
    fs.writeFileSync(mine, String(left.pid));
    return true;
  });
}

async function again(file: string, name: string): Promise<void> {
  for (const wait of waits) {
    await new Promise((go) => setTimeout(go, wait));
    try {
      await sendDue(file, name, Date.now(), 'again');
      break;
    } catch (e) {
      log(`again FAILED ${whyOf(e)}`);
    }
  }
  const mine = `${file}.again`;
  if (pidIn(mine) === process.pid) fs.rmSync(mine, { force: true });
}

async function main(): Promise<void> {
  if (process.env.CLAUDE_CODE_REMOTE !== 'true') return;
  if (verb === AGAIN) return again(stateFile, sessionTitle);
  let event = 'unread';
  let failed: { file: string; name: string } | undefined;
  try {
    const p = JSON.parse(fs.readFileSync(0, 'utf8')) as Payload;
    event = String(p.hook_event_name);
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${String(p.session_id).replace(/[^\w-]/g, '')}.json`);

    // The event is on record before anything waits on the network, so a slow Linear can delay
    // an alert and never lose one: whoever sends next reads the state fresh.
    const now = Date.now();
    if (dueOf(await change(file, (s) => ({ ...next(s, p, now), issueId: s.issueId ?? randomUUID() }))) === undefined) return;
    const name = nameOf(p);
    failed = { file, name };
    await sendDue(file, name, now, `${event} ${String(p.tool_name ?? '')}`);
  } catch (e) {
    const why = whyOf(e);
    log(`${event} FAILED ${why}`);
    let left = false;
    try {
      left = !!failed && (await leaveOne(failed.file, failed.name));
    } catch (x) {
      log(`${event} NOT TRIED AGAIN ${whyOf(x)}`);
    }
    // This event's plain stdout is read by the session, so a broken alert is not a silent one.
    if (event === 'UserPromptSubmit') process.stdout.write(`The stuck session alert could not be set (${why.slice(0, 200)}). ${left ? 'It is being tried again; until it is set, a freeze here is told to nobody.' : 'If this session freezes, nobody is told.'} Say so in your next message.`);
  }
}

void main();
