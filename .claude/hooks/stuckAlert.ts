// A session that is stuck or gone reaches the PM's phone (CUL-3229).
//
// WHY LINEAR. A frozen session cannot raise its hand, and a dead one has no hand. Linear's
// `issueReminder` is kept and delivered by Linear, so once it is set it arrives whatever
// happens to the session, and its phone notice shows the issue's title. So the alert is set
// BEFORE it is needed and pushed back while the session is alive: silence is what fires it.
//
// ONE ALERT ISSUE PER SESSION, in Canceled so no board or planner reads it as work. Its
// title says which session and on what. Trashing it cancels the reminder; bringing it back
// re-arms it. All measured on 2026-12-28 with throwaway issues.
//
//   running   45 minutes out, pushed back as tools finish      → "Went silent"
//   waiting   8 minutes from the prompt or question opening    → "Waiting on you"
//   failed    8 minutes from an API error ending the turn      → "Stopped on an error"
//   otherwise no alert
//
// It never decides a permission and prints no decision. Pure: no I/O, no clock;
// run-stuck-alert.ts is the shell.
//
// STATED BLIND SPOTS. Loud, an extra notice:
//   - Neither a tap to allow nor one to deny has an event of its own. A command that runs
//     past 8 minutes after it was allowed, and a denied one, still read as waiting.
//   - A turn the PM interrupts fires no Stop, so it reads as silent after 45 minutes, and
//     so does one tool call that runs that long with nothing else finishing.
// Quiet, no notice:
//   - A session that ended its turn is not watched: idle is not stuck. That includes work a
//     background subagent does after it, though a prompt that subagent opens is still told.
//   - A send gets two tries of 5 seconds. If Linear answers neither, a process left behind
//     tries again for about an hour and a half (AGAIN_MS), since a frozen session has no next
//     event to do it (CUL-3703). A machine that dies in that time, or a Linear that is down for
//     all of it, leaves what was set before: the 45 minute reminder, or none if this was the
//     first. A hook killed while sending blocks the next sends for up to 35 seconds.
//   - An alert the PM trashes by hand comes back at its next change or push, not before.
// Loud again: a machine that restarts forgets its alert issue, so the old one still fires.

import { createHash } from 'node:crypto';

export const SILENT_MS = 45 * 60_000;
export const WAITING_MS = 8 * 60_000;
/** A running session moves its reminder only when that buys this much, so most tools cost no call. */
export const PUSH_STEP_MS = 10 * 60_000;
const MIN_LEAD_MS = 60_000;
/** The wait before each new try at a send Linear did not answer. */
export const AGAIN_MS = [15_000, 30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 1_800_000, 1_800_000];

export type Wait = { key: string; agent: string; what: string; at: number };
export type State = {
  running: boolean;
  failed: { what: string; at: number } | null;
  waits: Wait[];
  /** What Linear last accepted: the alert's mark and when it is due. Null when none is set. */
  sent: { mark: string; due: number } | null;
  /** Chosen and saved before the first request, so a lost answer cannot leave a second issue. */
  issueId: string | null;
};
export type Alert = { mark: string; headline: string; due: number };
export type Payload = Record<string, unknown>;

export const EMPTY: State = { running: false, failed: null, waits: [], sent: null, issueId: null };

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Payload => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Payload) : {});
const short = (s: string, n: number): string => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > n ? `${line.slice(0, n - 1)}…` : line;
};

/** Key order is not promised to match between two events, so the input is sorted first. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Payload;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

// These two come back with the PM's answer added to their input, so the name alone is the key.
const ANSWERED_IN_PLACE = new Set(['AskUserQuestion', 'ExitPlanMode']);

export function waitKey(p: Payload): string {
  const tool = str(p.tool_name);
  // Hashed because the key is written to disk, and a command line can hold a secret.
  const input = ANSWERED_IN_PLACE.has(tool) ? '' : createHash('sha256').update(stable(p.tool_input)).digest('hex');
  return `${str(p.agent_id)}|${tool}|${input}`;
}

/**
 * What it waits on, for a phone. Never the command itself: a command line can hold a key.
 * A connector's tool shows its name alone, since its `description` is the text being sent.
 */
export function whatOf(p: Payload): string {
  const tool = str(p.tool_name);
  const input = obj(p.tool_input);
  if (tool.startsWith('mcp__')) return short(tool.replace(/^mcp__.*__/, ''), 90);
  if (tool === 'AskUserQuestion') {
    const first = Array.isArray(input.questions) ? obj(input.questions[0]) : {};
    return short(`a question, ${str(first.question) || 'unread'}`, 90);
  }
  if (tool === 'ExitPlanMode') return 'a plan';
  const detail = str(input.description) || (str(input.file_path).split('/').pop() ?? '');
  return short(detail ? `${tool}, ${detail}` : tool || 'a tool', 90);
}

const markOf = (w: Wait): string => `wait|${w.at}|${w.key}`;

/**
 * A wait whose reminder has fired, in a session that then did something else, is over or was
 * denied. Kept, it would hold the one alert slot and mute everything after it.
 */
const toldAndPast = (s: State, w: Wait, now: number): boolean => s.sent?.mark === markOf(w) && s.sent.due <= now;

/** The state after one hook event. An event it does not know changes nothing. */
export function next(before: State, p: Payload, now: number): State {
  const s = { ...before, waits: before.waits.filter((w) => !toldAndPast(before, w, now)) };
  const agent = str(p.agent_id);
  switch (str(p.hook_event_name)) {
    case 'UserPromptSubmit':
      // A background subagent can still be on a prompt while the main thread starts a turn.
      return { ...s, running: true, failed: null, waits: s.waits.filter((w) => w.agent !== '') };
    case 'PermissionRequest':
      return { ...s, waits: [...s.waits, { key: waitKey(p), agent, what: whatOf(p), at: now }] };
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'PermissionDenied': {
      // One finish answers one wait: the same command can be asked for twice at once.
      const done = s.waits.findIndex((w) => w.key === waitKey(p));
      const waits = s.waits.filter((_, i) => i !== done);
      // A background subagent's tool can finish after the main turn ended; no Stop follows
      // it, so it must not start the silence clock.
      return agent === '' ? { ...s, waits, running: true, failed: null } : { ...s, waits };
    }
    case 'SubagentStop':
      return agent === '' ? s : { ...s, waits: s.waits.filter((w) => w.agent !== agent) };
    case 'Stop':
      return { ...s, running: false, failed: null, waits: s.waits.filter((w) => w.agent !== '') };
    case 'StopFailure':
      return {
        ...s,
        running: false,
        failed: { what: short(str(p.error) || 'unknown', 60), at: now },
        waits: s.waits.filter((w) => w.agent !== ''),
      };
    // SessionEnd is left out on purpose: a machine that shuts down mid turn fires it, and
    // that is the death this exists to report.
    default:
      return s;
  }
}

/** The one alert this state calls for. A wait outranks an error, and an error a running turn. */
export function alertFor(s: State, now: number): Alert | null {
  const wait = s.waits[0];
  if (wait) {
    return { mark: markOf(wait), headline: `Waiting on you: ${wait.what}`, due: Math.max(wait.at + WAITING_MS, now + MIN_LEAD_MS) };
  }
  if (s.failed) {
    return { mark: `failed|${s.failed.at}`, headline: `Stopped on an error: ${s.failed.what}`, due: Math.max(s.failed.at + WAITING_MS, now + MIN_LEAD_MS) };
  }
  if (s.running) return { mark: 'running', headline: 'Went silent', due: now + SILENT_MS };
  return null;
}

/**
 * Whether Linear has to hear about it. A wait is sent once: sending it again would move the
 * reminder, and a session that keeps working beside an open prompt would hold it off for good.
 */
export function mustSend(s: State, alert: Alert | null): boolean {
  if (!alert) return s.sent !== null;
  if (!s.sent || s.sent.mark !== alert.mark) return true;
  return alert.mark === 'running' && alert.due - s.sent.due >= PUSH_STEP_MS;
}

/** Which session, in the PM's words: the row it builds, the /dispatch it runs, or its branch. */
export function sessionName(firstPrompt: string, branch: string): string {
  const row = /You are building ([^;\n]{3,60});/.exec(firstPrompt)?.[1];
  if (row) return row.trim();
  const args = /<command-name>\/?dispatch<\/command-name>[\s\S]*?<command-args>([^<]*)</.exec(firstPrompt)?.[1];
  const typed = /^\s*\/dispatch\b([^\n]*)/.exec(firstPrompt)?.[1];
  const project = args ?? typed;
  if (project !== undefined) return short(`dispatch ${project}`, 60);
  return short(branch.replace(/^claude\//, '') || 'a session with no branch', 60);
}

export const titleOf = (name: string, alert: Alert): string => `🔔 ${name} · ${alert.headline}`;

export function bodyOf(link: string | null): string {
  return [
    '**TL;DR — plain English:** a session needs a look. This is a notice, not a request: nothing here approves anything. Open the session to answer it.',
    link ? `\n[Open the session](${link})` : '',
    '\nWritten by the stuck session alert (`stuckAlert.ts`). It is not work: it stays in Canceled and goes to the trash when the session is moving again.',
  ].join('\n');
}
