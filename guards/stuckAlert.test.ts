// A stuck or dead session reaches the PM's phone (CUL-3229).
//
// The danger here is quiet: an alert that is dropped, put off or never set looks exactly
// like a session that is fine. So each rule that keeps one alive has a mutant below, run
// against an in-memory copy of the shipped source (C-18), and the shell is driven as the
// harness drives it, with a `curl` that records what Linear would have been told.
//
// NOT COVERED: whether the harness fires these events in a cloud session, and whether the
// phone buzzes. Both were tried by hand on a session frozen on purpose (the PR body).

import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import type * as Alert from '../.claude/hooks/stuckAlert';
import { createFixtureRoot, removeFixtureRoot } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const HOOKS = path.join(ROOT, '.claude', 'hooks');
const SOURCE = fs.readFileSync(path.join(HOOKS, 'stuckAlert.ts'), 'utf8');
type Mod = typeof Alert;
type Payload = Alert.Payload;

function load(source: string): Mod {
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} as Mod };
  new Function('module', 'exports', 'require', js)(module, module.exports, require);
  return module.exports;
}

const MIN = 60_000;
const bash = (event: string, command: string, extra: Payload = {}): Payload => ({
  hook_event_name: event,
  tool_name: 'Bash',
  tool_input: { command, description: 'Run the tests' },
  ...extra,
});
const ev = (hook_event_name: string, extra: Payload = {}): Payload => ({ hook_event_name, ...extra });
const ask = (event: string, input: Payload): Payload => ({ hook_event_name: event, tool_name: 'AskUserQuestion', tool_input: input });

/** Runs `[minute, payload]` steps as the shell does, and returns every send in order. */
function play(m: Mod, steps: [number, Payload][]): { at: number; headline: string | null; dueIn: number | null }[] {
  let s = m.EMPTY;
  const sends: { at: number; headline: string | null; dueIn: number | null }[] = [];
  for (const [minute, p] of steps) {
    const now = minute * MIN;
    s = m.next(s, p, now);
    const a = m.alertFor(s, now);
    if (!m.mustSend(s, a)) continue;
    s = { ...s, sent: a && { mark: a.mark, due: a.due } };
    sends.push({ at: minute, headline: a?.headline ?? null, dueIn: a && (a.due - now) / MIN });
  }
  return sends;
}

type Rule = { rule: string; steps: [number, Payload][]; want: { at: number; headline: string | null; dueIn: number | null }[] };
const silent = (at: number) => ({ at, headline: 'Went silent', dueIn: 45 });
const cleared = (at: number) => ({ at, headline: null, dueIn: null });
const waiting = (at: number, what = 'Bash, Run the tests') => ({ at, headline: `Waiting on you: ${what}`, dueIn: 8 });

const RULES: Rule[] = [
  { rule: 'a turn is watched from its first moment, and let go when it ends', steps: [[0, ev('UserPromptSubmit')], [1, ev('Stop')]], want: [silent(0), cleared(1)] },
  { rule: 'a turn nobody typed (a wake) is watched from its first tool', steps: [[0, bash('PostToolUse', 'ls')]], want: [silent(0)] },
  { rule: 'a working turn pushes the reminder back, in steps of ten minutes', steps: [[0, ev('UserPromptSubmit')], [9, bash('PostToolUse', 'ls')], [10, bash('PostToolUse', 'ls')]], want: [silent(0), silent(10)] },
  { rule: 'a prompt pulls the reminder in to 8 minutes', steps: [[0, ev('UserPromptSubmit')], [2, bash('PermissionRequest', 'a')]], want: [silent(0), waiting(2)] },
  { rule: 'an answered prompt goes back to the long reminder', steps: [[0, ev('UserPromptSubmit')], [2, bash('PermissionRequest', 'a')], [3, bash('PostToolUse', 'a')]], want: [silent(0), waiting(2), silent(3)] },
  {
    rule: 'work beside an open prompt never moves its reminder',
    steps: [[2, bash('PermissionRequest', 'a')], [4, bash('PostToolUse', 'b')], [6, bash('PostToolUse', 'a', { agent_id: 'x' })], [9, bash('PostToolUse', 'c')]],
    want: [waiting(2)],
  },
  {
    rule: 'a second prompt still open keeps its own clock',
    steps: [[0, bash('PermissionRequest', 'a')], [1, bash('PermissionRequest', 'b')], [2, bash('PostToolUse', 'a')]],
    want: [waiting(0), { ...waiting(2), dueIn: 7 }],
  },
  {
    rule: 'a second prompt already overdue is told at once',
    steps: [[0, bash('PermissionRequest', 'a')], [1, bash('PermissionRequest', 'b')], [60, bash('PostToolUse', 'a')]],
    want: [waiting(0), { ...waiting(60), dueIn: 1 }],
  },
  {
    rule: 'an answered question clears though its input came back with the answer',
    steps: [[0, ask('PermissionRequest', { questions: [{ question: 'Ship it?' }] })], [1, ask('PostToolUse', { questions: [{ question: 'Ship it?' }], answers: { a: 'b' } })]],
    want: [waiting(0, 'a question, Ship it?'), silent(1)],
  },
  {
    rule: 'a denied prompt does not mute the next one, or a death after it',
    steps: [[0, ev('UserPromptSubmit')], [1, bash('PermissionRequest', 'a')], [20, bash('PostToolUse', 'b')], [30, bash('PermissionRequest', 'c')], [50, bash('PostToolUse', 'b')]],
    want: [silent(0), waiting(1), silent(20), waiting(30), silent(50)],
  },
  {
    rule: 'an overdue prompt keeps its reminder until that has fired',
    steps: [[0, bash('PermissionRequest', 'a')], [1, bash('PermissionRequest', 'b')], [60, bash('PostToolUse', 'a')], [60.5, bash('PostToolUse', 'c')]],
    want: [waiting(0), { ...waiting(60), dueIn: 1 }],
  },
  {
    rule: 'one finish answers one of two identical prompts',
    steps: [[0, bash('PermissionRequest', 'a')], [1, bash('PermissionRequest', 'a')], [2, bash('PostToolUse', 'a')]],
    want: [waiting(0), { ...waiting(2), dueIn: 7 }],
  },
  { rule: 'key order in the input does not lose the match', steps: [[0, { ...bash('PermissionRequest', 'a'), tool_input: { a: 1, b: 2 } }], [1, { ...bash('PostToolUse', 'a'), tool_input: { b: 2, a: 1 } }]], want: [waiting(0, 'Bash'), silent(1)] },
  { rule: 'a refusal by auto mode is not a wait', steps: [[0, bash('PermissionRequest', 'a')], [1, bash('PermissionDenied', 'a')]], want: [waiting(0), silent(1)] },
  {
    rule: "a background subagent's prompt outlives the main turn, and ends with the subagent",
    steps: [[0, bash('PermissionRequest', 'a', { agent_id: 'x' })], [1, ev('Stop')], [2, ev('UserPromptSubmit')], [3, ev('StopFailure', { error: 'server_error' })], [4, ev('SubagentStop', { agent_id: 'x' })]],
    want: [waiting(0), { at: 4, headline: 'Stopped on an error: server_error', dueIn: 7 }],
  },
  { rule: "a subagent's tool after the turn ended starts no clock", steps: [[0, ev('UserPromptSubmit')], [1, ev('Stop')], [2, bash('PostToolUse', 'a', { agent_id: 'x' })]], want: [silent(0), cleared(1)] },
  { rule: 'a turn that dies on an API error is told in 8 minutes', steps: [[0, ev('UserPromptSubmit')], [1, ev('StopFailure', { error: 'rate_limit' })]], want: [silent(0), { at: 1, headline: 'Stopped on an error: rate_limit', dueIn: 8 }] },
  {
    rule: 'a failure is told once, whatever a background subagent goes on doing',
    steps: [[0, ev('StopFailure', { error: 'overloaded' })], [30, bash('PostToolUse', 'a', { agent_id: 'x' })]],
    want: [{ at: 0, headline: 'Stopped on an error: overloaded', dueIn: 8 }],
  },
  { rule: 'a failed turn that starts again is a running one', steps: [[0, ev('StopFailure', { error: 'overloaded' })], [1, ev('UserPromptSubmit')]], want: [{ at: 0, headline: 'Stopped on an error: overloaded', dueIn: 8 }, silent(1)] },
  { rule: 'the session ending mid turn does not call the alert off', steps: [[0, ev('UserPromptSubmit')], [1, ev('SessionEnd', { reason: 'other' })]], want: [silent(0)] },
];

const run = (m: Mod, r: Rule): string => JSON.stringify(play(m, r.steps));

describe('when the PM is told (CUL-3229)', () => {
  const live = load(SOURCE);
  test.each(RULES)('$rule', (r) => {
    expect(play(live, r.steps)).toEqual(r.want);
  });

  // `from` must appear exactly once in the shipped source: fix a mutant, never drop it.
  const MUTANTS: { from: string; to: string }[] = [
    { from: "      return { ...s, running: true, failed: null, waits: s.waits.filter((w) => w.agent !== '') };", to: '      return s;' },
    { from: 'WAITING_MS = 8 *', to: 'WAITING_MS = 80 *' },
    { from: 'SILENT_MS = 45 *', to: 'SILENT_MS = 450 *' },
    { from: 'PUSH_STEP_MS = 10 *', to: 'PUSH_STEP_MS = 100 *' },
    { from: "return alert.mark === 'running' && ", to: 'return ' },
    { from: "['AskUserQuestion', 'ExitPlanMode']", to: '[]' },
    { from: '.sort().map((k)', to: '.map((k)' },
    { from: "    case 'PermissionDenied': {", to: '    case "x": {' },
    { from: 'findIndex((w) => w.key === waitKey(p))', to: 'findIndex((w) => w.key.split("|")[1] === str(p.tool_name))' },
    { from: 'const waits = s.waits.filter((_, i) => i !== done);', to: 'const waits: Wait[] = [];' },
    { from: "agent === '' ? { ...s, waits, running: true, failed: null } : { ...s, waits }", to: '{ ...s, waits, running: true, failed: null }' },
    { from: "return { ...s, running: false, failed: null, waits: s.waits.filter((w) => w.agent !== '') };", to: 'return { ...s, running: false, failed: null, waits: [] };' },
    { from: 'return agent === \'\' ? s : { ...s, waits: s.waits.filter((w) => w.agent !== agent) };', to: 'return s;' },
    { from: "    case 'StopFailure':\n", to: '' },
    { from: 'before.waits.filter((w) => !toldAndPast(before, w, now))', to: 'before.waits' },
    { from: 's.sent?.mark === markOf(w) && s.sent.due <= now', to: 'w.at + WAITING_MS <= now' },
    { from: 's.sent.due <= now;', to: 'w.at + WAITING_MS <= now;' },
    { from: ' && s.sent.due <= now;', to: ';' },
    { from: '(_, i) => i !== done)', to: '(w) => w.key !== waitKey(p))' },
    { from: "    case 'Stop':\n", to: "    case 'Stop':\n    case 'SessionEnd':\n" },
    { from: 'due: Math.max(wait.at + WAITING_MS, now + MIN_LEAD_MS)', to: 'due: wait.at + WAITING_MS' },
    { from: '`wait|${w.at}|${w.key}`', to: "'wait'" },
    { from: 'if (!alert) return s.sent !== null;', to: 'if (!alert) return false;' },
  ];
  test.each(MUTANTS)('the rules die without: $from', ({ from, to }) => {
    expect(SOURCE.split(from)).toHaveLength(2);
    const mutant = load(SOURCE.replace(from, () => to));
    expect(RULES.some((r) => run(mutant, r) !== JSON.stringify(r.want))).toBe(true);
  });
});

describe('what the phone shows', () => {
  const m = load(SOURCE);
  it('names the row, the dispatch or the branch', () => {
    expect(m.sessionName('<x>\nYou are building Workflow v3 PR-03; its one-line What is', 'claude/b')).toBe('Workflow v3 PR-03');
    expect(m.sessionName('<command-message>dispatch</command-message>\n<command-name>/dispatch</command-name>\n<command-args>Record</command-args>', 'b')).toBe('dispatch Record');
    expect(m.sessionName('/dispatch Workflow v3\nmore', 'b')).toBe('dispatch Workflow v3');
    expect(m.sessionName('fix the thing', 'claude/kind-rubin')).toBe('kind-rubin');
    expect(m.sessionName('', '')).toBe('a session with no branch');
  });
  it('never carries the command, in the title or in the key kept on disk', () => {
    const p = { tool_name: 'Bash', tool_input: { command: 'curl -H "key: hunter2"' } };
    expect(m.whatOf(p)).toBe('Bash');
    expect(m.waitKey(p)).not.toContain('hunter2');
    expect(m.whatOf({ tool_name: 'mcp__Calendar__create_event', tool_input: { description: 'the text being sent' } })).toBe('create_event');
  });
});

describe('the shell', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('cul3229-shell');
  });
  afterEach(() => removeFixtureRoot(root));

  /** One hook run, as the settings file runs it, with Linear played by `answer`, a line of bash. */
  function hook(payload: string, answer: string, env: Record<string, string> = {}) {
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\nREQ=$(cat)\necho "$REQ" >> "${root}/asked.txt"\n${answer}\n`, { mode: 0o755 });
    return spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(HOOKS, 'run-stuck-alert.ts')], {
      input: payload,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: root, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: ROOT, STUCK_ALERT_AGAIN_MS: 'none', ...env },
    });
  }
  /** Every request in order: what it did, to which issue, and how far out it set the reminder. */
  const asked = () => {
    const file = path.join(root, 'asked.txt');
    const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('data-binary')) : [];
    return lines.map((l) => {
      const { query, variables: v } = JSON.parse(JSON.parse(l.slice('data-binary = '.length)) as string) as { query: string; variables: { id: string; at?: string } };
      const did = ['issueCreate', 'issueUnarchive', 'issueDelete'].filter((m) => query.includes(m)).join('+');
      return { did, id: v.id, minutes: v.at ? Math.round((Date.parse(v.at) - Date.now()) / MIN) : null };
    });
  };
  const did = () => asked().map((a) => `${a.did} ${a.minutes ?? ''}`.trim());
  const YES = `echo '{"data":{"ok":true}}'`;
  const NONE_YET = `if [[ $REQ == *issueUnarchive* ]]; then echo '{"errors":[{"message":"Entity not found: Issue"}],"data":null}'; else ${YES}; fi`;
  const at = (p: Payload): string => JSON.stringify({ session_id: 's', ...p });

  it('keeps one issue across two turns, brought back from the trash each time', () => {
    const steps: [Payload, string][] = [
      [ev('UserPromptSubmit'), NONE_YET],
      [bash('PermissionRequest', 'a'), YES],
      [bash('PostToolUse', 'a'), YES],
      [bash('PostToolUse', 'b'), YES],
      [ev('Stop'), YES],
      [ev('UserPromptSubmit'), YES],
    ];
    for (const [p, answer] of steps) {
      const r = hook(at(p), answer);
      expect([r.status, r.stdout, r.stderr]).toEqual([0, '', '']);
    }
    expect(did()).toEqual(['issueUnarchive 45', 'issueCreate 45', 'issueUnarchive 8', 'issueUnarchive 45', 'issueDelete', 'issueUnarchive 45']);
    expect(new Set(asked().map((a) => a.id)).size).toBe(1);
  });

  it('repeats a request whose answer was lost, on the same issue: once at once, then at the next event', () => {
    hook(at(ev('UserPromptSubmit')), 'exit 28');
    expect(did()).toEqual(['issueUnarchive 45', 'issueUnarchive 45']);
    hook(at(bash('PostToolUse', 'a')), YES);
    expect(did()).toHaveLength(3);
    expect(new Set(asked().map((a) => a.id)).size).toBe(1);
  });

  it('brings the alert back when the call that trashed it lost its answer', () => {
    hook(at(ev('UserPromptSubmit')), YES);
    hook(at(ev('Stop')), 'exit 28');
    hook(at(ev('UserPromptSubmit')), YES);
    expect(did()).toEqual(['issueUnarchive 45', 'issueDelete', 'issueDelete', 'issueUnarchive 45']);
  });

  it('is content when the issue it would trash was never made', () => {
    hook(at(ev('UserPromptSubmit')), 'exit 7');
    hook(at(ev('Stop')), `echo '{"errors":[{"message":"Entity not found: Issue"}],"data":null}'`);
    hook(at(ev('Stop')), YES);
    expect(did().filter((d) => d === 'issueDelete')).toHaveLength(1);
  });

  it('costs the session nothing when Linear is down, and says so where the session reads it', () => {
    const prompt = hook(at(bash('PermissionRequest', 'a')), 'exit 7');
    expect([prompt.status, prompt.stdout]).toEqual([0, '']);
    const turn = hook(at(ev('UserPromptSubmit')), 'exit 7');
    expect(turn.status).toBe(0);
    expect(turn.stdout).toContain('could not be set');
  });

  // CUL-3703: on Dec 30 and 31 a prompt opened while Linear timed out, and no later event tried again.
  describe('a send Linear did not answer', () => {
    const SOON = { STUCK_ALERT_AGAIN_MS: '300,300,300,300,300,300,300,300,300,300' };
    const waiting = () => fs.existsSync(path.join(root, 'stuck-alert', 's.json.again'));
    const until = async (what: () => boolean) => {
      for (let i = 0; i < 200 && !what(); i += 1) await new Promise((go) => setTimeout(go, 50));
      expect(what()).toBe(true);
    };
    const answer = (line: string) => fs.writeFileSync(path.join(root, 'bin', 'curl'), `#!/bin/bash\nREQ=$(cat)\necho "$REQ" >> "${root}/asked.txt"\n${line}\n`, { mode: 0o755 });

    it('is tried again with no other event, until it is set, and then no more', async () => {
      expect(hook(at(bash('PermissionRequest', 'a')), 'exit 28', SOON).status).toBe(0);
      await until(() => did().length >= 4); // two at once, and at least one more round
      answer(YES);
      await until(() => !waiting());
      const { sent } = JSON.parse(fs.readFileSync(path.join(root, 'stuck-alert', 's.json'), 'utf8')) as Alert.State;
      expect(sent?.mark).toMatch(/^wait\|/);
      expect(new Set(asked().map((a) => a.id)).size).toBe(1);
      expect(did().at(-1)).toBe('issueUnarchive 8');
      const n = did().length;
      await new Promise((go) => setTimeout(go, 700));
      expect(did()).toHaveLength(n);
    }, 20_000);

    it('leaves one process, however many fail, and it ends when all its tries do', async () => {
      const SLOW = { STUCK_ALERT_AGAIN_MS: '2500' };
      hook(at(bash('PermissionRequest', 'a')), 'exit 28', SLOW);
      hook(at(bash('PermissionRequest', 'b')), 'exit 28', SLOW);
      expect(waiting()).toBe(true);
      await until(() => !waiting());
      expect(did()).toHaveLength(6); // two for each hook, and one round for the pair
    }, 20_000);

    it('takes the place of one that was killed, and says it is trying only when it is', async () => {
      fs.mkdirSync(path.join(root, 'stuck-alert'));
      const dead = spawnSync('true').pid;
      fs.writeFileSync(path.join(root, 'stuck-alert', 's.json.again'), String(dead));
      expect(hook(at(ev('UserPromptSubmit')), 'exit 28', { STUCK_ALERT_AGAIN_MS: '1000' }).stdout).toContain('nobody is told until a retry, now running, sets it.');
      await until(() => !waiting());
      expect(did()).toHaveLength(4);
      expect(hook(at(ev('UserPromptSubmit')), 'exit 28').stdout).toContain('If this session freezes, nobody is told.');
    }, 20_000);

    it('is let go when what it was for is over', async () => {
      hook(at(bash('PermissionRequest', 'a')), 'exit 28', { STUCK_ALERT_AGAIN_MS: '1500' });
      hook(at(ev('Stop')), YES);
      await until(() => !waiting());
      expect(did()).toEqual(['issueUnarchive 8', 'issueUnarchive 8', 'issueDelete']);
    }, 20_000);

    it('waits about an hour and a half in all, the first of them short', () => {
      const { AGAIN_MS } = load(SOURCE);
      expect(AGAIN_MS[0]).toBeLessThanOrEqual(30_000);
      expect(AGAIN_MS.reduce((a, b) => a + b) / MIN).toBeCloseTo(90.75);
    });
  });

  it('sends a prompt that opens while another send is slow', async () => {
    const slow = new Promise((done) => {
      const bin = path.join(root, 'slow');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\ncat >> "${root}/asked.txt"\necho >> "${root}/asked.txt"\nsleep 2\n${YES}\n`, { mode: 0o755 });
      const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(HOOKS, 'run-stuck-alert.ts')], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: root, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: ROOT },
      });
      child.stdin.end(at(ev('UserPromptSubmit')));
      child.on('close', done);
    });
    while (did().length === 0) await new Promise((go) => setTimeout(go, 50));
    expect(hook(at(bash('PermissionRequest', 'a')), YES).status).toBe(0);
    await slow;
    expect(did()).toEqual(['issueUnarchive 45', 'issueUnarchive 8']);
  }, 20_000);

  it('starts again from a state file that was cut short', () => {
    fs.mkdirSync(path.join(root, 'stuck-alert'));
    fs.writeFileSync(path.join(root, 'stuck-alert', 's.json'), '{"running":tr');
    hook(at(bash('PermissionRequest', 'a')), YES);
    expect(did()).toEqual(['issueUnarchive 8']);
  });

  it('answers a payload it cannot read with nothing', () => {
    const r = hook('not json', YES);
    expect([r.status, r.stdout, did()]).toEqual([0, '', []]);
  });

  it("does nothing at the PM's own terminal", () => {
    hook(at(ev('UserPromptSubmit')), YES, { CLAUDE_CODE_REMOTE: '' });
    expect(did()).toEqual([]);
  });
});

describe('the settings file', () => {
  type Hooks = Record<string, { matcher?: string; hooks: { command: string; timeout?: number }[] }[]>;
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8')) as { hooks: Hooks };
  const events = Object.keys(hooks).filter((e) => hooks[e].some((g) => !g.matcher && g.hooks.some((h) => h.command.includes('run-stuck-alert.ts') && h.command.endsWith('|| true') && h.timeout === 30)));

  it('sends every event the rules read, unfiltered, and none that would call an alert off as a session dies', () => {
    const read = [...SOURCE.matchAll(/^ {4}case '(\w+)':/gm)].map((x) => x[1]);
    expect(events.sort()).toEqual(read.sort());
    expect(events).not.toContain('SessionEnd');
  });
});
