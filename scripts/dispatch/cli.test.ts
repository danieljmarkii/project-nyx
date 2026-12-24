// The command line, run as the dispatcher runs it: a facts file and the session's own record
// go in, text comes out (CUL-3367, R2 and R6). The rules are proven beside their modules;
// this proves they are wired, in the order a dispatcher reads them.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { OLD, SELF, id, meterEvent, callLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, SEEDED, typedLine, webEvent } from './fixtures/record.ts';
import type { PlanInput } from './plan.ts';

const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
const ALIAS = 'Fixture go';
const NOON = '2026-12-24T18:00:00Z'; // noon in Chicago
const OFFERED = '2026-12-24T16:00:00Z';
const TYPED = '2026-12-24T16:05:00Z';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-cli-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Extra = { updates?: string[]; mainRuns?: unknown; needsAction?: Record<string, string>; go?: unknown; wakes?: PlanInput['wakes'] };
type Facts = Partial<PlanInput> & Extra;
const GREEN = [{ status: 'in_progress', conclusion: null, head_sha: 'bbb', created_at: '2026-12-24T17:55:00Z' }, { status: 'completed', conclusion: 'success', head_sha: 'aaa', created_at: '2026-12-24T17:30:00Z' }];
const issues: PlanInput['issues'] = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`CUL-900${i + 1}`, { id: `CUL-900${i + 1}`, state: 'Todo', labels: [] }]));
const facts = (over: Facts = {}): Facts => ({
  now: NOON,
  project: { name: `${ALIAS}: a project for the preflight`, description: PAGE, url: 'https://linear.app/projectnyx/project/fixture-go-0a1b2c3d4e5f', firstDispatch: true },
  prs: [], issues, claims: [], sessions: {}, launches: [], wakes: [],
  mainMigrations: ['supabase/migrations/149_before.sql'],
  appliedMigrations: ['before'],
  mainRuns: GREEN,
  needsAction: {},
  updates: [],
  ...over,
});
const merged = (n: number, row: string) => ({ number: n, title: `${ALIAS} PR-${row}: x`, state: 'merged' as const, headRef: `claude/fixture-go-pr${row}-12241606`, createdAt: TYPED, mergedAt: '2026-12-24T17:00:00Z' });
const started = (row: string, session: string) => ({ project: ALIAS, row, issue: `CUL-90${row}`, session, branch: `claude/fixture-go-pr${row}-12241606`, at: '2026-12-24T16:06:00Z', how: 'go' as const });

let runs = 0;
// `record`: the session's own file, or null for a machine with none.
function cli(args: (at: (name: string, text: string) => string, factsFile: string) => string[], f: Facts, record: string[] | null, session = SELF) {
  const home = path.join(dir, `run-${++runs}`);
  const projects = path.join(home, '.claude', 'projects', 'repo');
  fs.mkdirSync(projects, { recursive: true });
  if (record) fs.writeFileSync(path.join(projects, 'local-1.jsonl'), `${record.join('\n')}\n`);
  const put = (name: string, text: string) => {
    fs.writeFileSync(path.join(home, name), text);
    return path.join(home, name);
  };
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/dispatch/cli.ts', ...args(put, put('facts.json', JSON.stringify(f)))], {
    cwd: path.resolve(__dirname, '../..'),
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: home, CLAUDE_CODE_SESSION_ID: 'local-1', CLAUDE_CODE_REMOTE_SESSION_ID: session.replace('session_', 'cse_') },
  });
  return { status: out.status, text: out.stdout, err: out.stderr, lines: out.stdout.trimEnd().split('\n') };
}
const plan = (f: Facts, record: string[] | null, session?: string) => cli((_, file) => ['plan', file], f, record, session);
const checkUpdate = (update: string, f: Facts, record: string[] | null) => cli((put, file) => ['check-update', put('update.md', update), file], f, record);
const closing = (text: string) => text.split('\n').filter((l) => /^ {2}(Dispatcher|Teach|Check-in|Go|Queued):/.test(l)).map((l) => l.trim());
const updateOf = (text: string) => ['**/dispatch run**', '', ...closing(text)].join('\n');

// The session prints the kickoff's offer, as the command line gave it.
const HELLO = saidLine(1, '2026-12-24T15:59:00Z', 'Reading the page.');
const kickoff = plan(facts(), [HELLO]);
const OFFER = kickoff.lines.slice(kickoff.lines.indexOf('--- offer ---') + 1, kickoff.lines.indexOf('--- end offer ---')).join('\n');
const said = saidLine(2, OFFERED, `Here is where the project stands.\n\n${OFFER}`);
const reads = (go = phoneEvent(3, TYPED, 'Go project')) => readLines(SELF, saidEvent(2, OFFERED, `Here is where the project stands.\n\n${OFFER}`), go);
const WITH_GO = [HELLO, said, typedLine(3, TYPED, 'Go project'), ...reads()];

describe('one go, from the offer to the next session', () => {
  it('with no go it offers the project last, and starts nothing', () => {
    expect(kickoff.status).toBe(0);
    expect(kickoff.text).toContain('\nOne go: none\n');
    expect(kickoff.text).not.toMatch(/Start now/);
    expect(kickoff.text).toContain('Proposed, each needing a pick (rank order): PR-01');
    expect(kickoff.lines.at(-1)).toBe('--- end offer ---');
    expect(OFFER).toMatch(/^\*\*Go project · Fixture go\*\* · https:/);
    expect(closing(kickoff.text)).toEqual([`Dispatcher: ${SELF}`, 'Teach: none', 'Check-in: none', 'Go: none', 'Queued: none']);
  });

  it('a typed go is found, and starts nothing until the platform\'s copies are read', () => {
    const p = plan(facts(), [HELLO, said, typedLine(3, TYPED, 'Go project')]);
    expect(p.text).toContain(`One go: found, not checked yet.`);
    expect(p.text).toContain(` get_event · session_id ${SELF} · event_uuid ${id(2)}\n get_event · session_id ${SELF} · event_uuid ${id(3)}`);
    expect(p.text).not.toMatch(/Start now/);
    // Nor is it asked for again.
    expect(p.text).not.toContain('--- offer ---');
  });

  it('typed on a phone and proven, it starts every ready row, a first run included', () => {
    const p = plan(facts(), WITH_GO);
    expect(p.text).toContain(`One go: typed ${TYPED} in ${SELF}, covering 6 rows`);
    expect(p.text).toMatch(/\nStart now, no word needed: PR-01, PR-07\n PR-01 {2}The first printer {2}· build\n/);
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-06'); // off the path
    expect(p.text).not.toContain('--- offer ---');
    expect(closing(p.text)).toContain(`Go: ${SELF} · offer ${id(2)} · go ${id(3)}`);
  });

  it('typed while the session was working, it counts the same', () => {
    expect(plan(facts(), [HELLO, said, queuedLine(3, TYPED, 'go project'), ...reads(webEvent(3, TYPED, 'go project'))]).text).toContain('Start now, no word needed: PR-01, PR-07');
  });

  it('when a row merges the next ones start with no second word, and a gap in a note is dispatch\'s', () => {
    // Neither session is sent to be read for a prompt: one landed its row, one is working.
    const f = facts({ prs: [merged(901, '01')], launches: [started('01', 's1'), started('07', 's7')], sessions: { s1: 'completed', s7: 'working' } });
    const p = plan(f, WITH_GO);
    expect(p.text).toContain('Start now, no word needed: PR-02, PR-03, PR-04');
    expect(p.text).toContain('plan-gated: migration');
    const next = plan({ ...f, prs: [merged(901, '01'), merged(902, '02'), merged(907, '07')], sessions: { s1: 'completed', s7: 'completed' } }, WITH_GO);
    expect(next.text).toContain('Covered, and yours to put right before they start (then run plan again):\n PR-05 — no `Done when` line in its build note');
  });

  it('a session that takes over reads the same two messages and starts the next row', () => {
    const NEXT = 'session_01Successor';
    const go = `Go: ${SELF} · offer ${id(2)} · go ${id(3)}`;
    const f = facts({ updates: [`**/dispatch run**\n\nDispatcher: ${NEXT}\nTeach: none\nCheck-in: none\n${go}\nQueued: none`] });
    const before = plan(f, [HELLO], NEXT);
    expect(before.text).toContain(` get_event · session_id ${SELF} · event_uuid ${id(3)}`);
    // Not made yet, the pointer is carried on, never dropped.
    expect(closing(before.text)).toContain(go);
    const after = plan(f, [HELLO, ...reads()], NEXT);
    expect(after.text).toContain('Start now, no word needed: PR-01, PR-07');
    expect(closing(after.text)).toContain(go);
  });

  it('a go typed after a hand over counts in the session that took over', () => {
    const f = facts({ updates: [`**/dispatch run**\n\nDispatcher: ${SELF}\nTeach: none\nCheck-in: none\nGo: none\nQueued: none`] });
    expect(plan(f, WITH_GO).text).toContain('Start now, no word needed: PR-01, PR-07');
    // The predecessor's go, by the pointer its own run update carried.
    const theirs = readLines(OLD, saidEvent(2, OFFERED, OFFER), webEvent(3, TYPED, 'go project', OLD));
    const carried = `**/dispatch run**\n\nGo: ${OLD} · offer ${id(2)} · go ${id(3)}`;
    expect(plan(facts({ updates: [carried] }), [HELLO, ...theirs]).text).toContain('Start now, no word needed: PR-01, PR-07');
    // Even past a newer run update that says none (posted before its reads were made).
    expect(plan(facts({ updates: ['**/dispatch run**\n\nGo: none', carried] }), [HELLO, ...theirs]).text).toContain('Start now, no word needed: PR-01, PR-07');
  });
});

describe('what stands in for a go, and does not', () => {
  it('a go written into the facts file is dropped', () => {
    const p = plan(facts({ go: { session: SELF, offer: id(2), go: id(3), at: TYPED, rows: [{ row: '01', what: 'The first printer' }], except: [] } }), [HELLO]);
    expect(p.text).toContain('\nOne go: none\n');
    expect(p.text).not.toMatch(/Start now/);
    // Nor does it reach the plan, or the line the next session would read.
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-01');
    expect(closing(p.text)).toContain('Go: none');
  });

  it('a message another session sent is not one the PM typed', () => {
    const p = plan(facts(), [HELLO, said, typedLine(3, TYPED, 'Go project'), ...reads(webEvent(3, TYPED, 'Go project', SELF, SEEDED))]);
    expect(p.text).toMatch(/\nOne go: none \(its go .* was not typed \(mcp_create_session\)\)\n/);
    expect(p.text).not.toMatch(/Start now/);
  });

  it('with no record there is no go and no offer, the rows can still be picked, and nothing fails', () => {
    const p = plan(facts(), null);
    expect(p.status).toBe(0);
    expect(p.text).toContain("One go: this session's own record was not read, so none can be found or offered here. Every row needs a typed pick; tell the PM.");
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-01');
    expect(p.text).not.toContain('--- offer ---');
    expect(p.lines.at(-1)).toBe('Size: not read, and it holds nothing.');
  });

  it('an update carries the go this run proved, or none', () => {
    const p = plan(facts(), WITH_GO);
    expect(checkUpdate(updateOf(p.text), facts(), WITH_GO)).toMatchObject({ status: 0, text: 'OK\n' });
    const forged = checkUpdate(updateOf(p.text), facts(), [HELLO]);
    expect(forged.status).toBe(1);
    expect(forged.text).toContain('Go: is not the line plan printed ("Go: none")');
    const dropped = checkUpdate(updateOf(p.text).replace(/^Go: .*$/m, 'Go: none'), facts(), WITH_GO);
    expect(dropped.text).toContain(`Go: is not the line plan printed ("Go: ${SELF} · offer ${id(2)} · go ${id(3)}")`);
  });
});

describe('what holds a proven go', () => {
  const held = (over: Facts, record = WITH_GO) => {
    const p = plan(facts(over), record);
    expect(p.text).not.toMatch(/Start now, no word needed/);
    return p.text;
  };

  it('main broken, or not read', () => {
    expect(held({ mainRuns: { workflow_runs: [{ status: 'completed', conclusion: 'failure', head_sha: 'abcdef1234', created_at: '2026-12-24T17:30:00Z' }] } })).toMatch(/ Paused: main is broken: its newest finished CI run says failure at abcdef123\n[^]*\nReady under the go, and held by the line above: PR-01, PR-07\n/);
    expect(held({ mainRuns: undefined })).toMatch(/ Not read, so nothing starts yet: main's newest finished CI run/);
  });

  it('a pause typed here, or posted from another session, and the offer comes back with it', () => {
    const typed = held({}, [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'pause')]);
    expect(typed).toContain(' Paused: you paused it (2026-12-24T17:00:00Z); "go project" starts it again');
    expect(typed).toContain('--- offer ---');
    expect(held({ updates: ['**/dispatch pause** · Fixture go · 2026-12-24T17:30:00Z'] })).toContain(' Paused: you paused it (2026-12-24T17:30:00Z)');
  });

  it('the night', () => {
    expect(held({ now: '2026-12-25T05:00:00Z' })).toMatch(/Ready under the go, held for the night \(10 PM to 7 AM\): PR-01, PR-07\. Arm one check-in for 07:30\./);
  });

  it('a session that may sit on a prompt, until it is read; one that waits for an answer holds nothing else', () => {
    const f = { launches: [started('01', 's1')], sessions: { s1: 'blocked' as const } };
    expect(held({ ...f, needsAction: {} })).toMatch(/ Not read, so nothing starts yet: whether these sessions sit on a prompt: s1 \(get_session/);
    expect(held({ ...f, needsAction: { s1: 'Approve or deny Bash' } })).toMatch(/ Paused: a session is frozen: PR-01 — a permission prompt: "Approve or deny Bash"/);
    const asked = plan(facts({ ...f, needsAction: { s1: 'Rule the plan: (a) or (b)' } }), WITH_GO).text;
    expect(asked).toContain('Start now, no word needed: PR-07\n');
    // Its row is taken, however old the claim, and is under Needs you, never offered again.
    expect(asked).toContain(' PR-01 — waiting for your answer in its session (s1, since 2026-12-24T16:06:00Z)');
    expect(asked).toContain('* **Needs you:** PR-01 (an answer in its session, since 12/24)');
    expect(asked).not.toMatch(/Proposed[^\n]*PR-01/);
  });

  it('a weekly meter that runs out early', () => {
    const resets = Date.parse('2026-12-28T18:00:00Z') / 1000; // three days gone, four to go
    const meter = (used: number) => callLines('list_events', { session_id: SELF, kinds: ['rate_limit_event'] }, { data: [meterEvent('2026-12-24T17:50:00Z', used, resets)] });
    expect(held({}, [...WITH_GO, ...meter(0.6)])).toMatch(/ Paused: the weekly usage meter runs out before it resets \(60% used, on pace for 140%\)/);
    expect(plan(facts(), [...WITH_GO, ...meter(0.3)]).text).toContain('Start now, no word needed: PR-01, PR-07');
  });
});

// R2, "Done when": a dispatcher past 150K launches a row the PM named and starts no
// replacement first, and one that has just been shortened launches the next row correctly.
describe('the size of the session never stops a launch', () => {
  const sized = (tokens: number) => saidLine(9, '2026-12-24T17:59:00Z', 'Reading.', { message: { role: 'assistant', content: [{ type: 'text', text: 'Reading.' }], usage: { cache_read_input_tokens: tokens } } });

  it('at 160K it starts the row and says nothing of a hand off', () => {
    const p = plan(facts(), [...WITH_GO, sized(160_000)]);
    expect(p.status).toBe(0);
    expect(p.text).toContain('Start now, no word needed: PR-01, PR-07');
    expect(p.text).not.toMatch(/Hand over|REFUSED|Successor/);
  });

  it('past 400K it starts the row first and hands over last', () => {
    const p = plan(facts(), [...WITH_GO, sized(587_000)]);
    expect(p.status).toBe(0);
    const at = (s: string) => p.text.indexOf(s);
    expect(at('Start now, no word needed: PR-01, PR-07')).toBeGreaterThan(-1);
    expect(at('Hand over after this run: this session holds 587000 tokens')).toBeGreaterThan(at('Board ('));
    expect(p.text).toContain(`       Successor: <the new session id>\n       Teach: none\n       Check-in: none\n       Go: ${SELF} · offer ${id(2)} · go ${id(3)}`);
    expect(p.lines.at(-1)).toMatch(/^ {2}4\. Stop\./);
  });

  it('just shortened, it still holds the go and starts the next row', () => {
    const cut = JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: id(20), timestamp: '2026-12-24T17:58:00Z', compactMetadata: { preTokens: 368_000, postTokens: 52_000 } });
    const summary = JSON.stringify({ type: 'user', uuid: id(21), timestamp: '2026-12-24T17:58:01Z', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued. The PM typed "stop".' } });
    const f = facts({ prs: [merged(901, '01'), merged(907, '07')], launches: [started('01', 's1'), started('07', 's7')], sessions: { s1: 'completed', s7: 'completed' } });
    const p = plan(f, [...WITH_GO, cut, summary]);
    expect(p.text).toContain('Start now, no word needed: PR-02, PR-03, PR-04');
    expect(p.text).not.toMatch(/Hand over|Paused/);
  });

  it('the progress update is written at any size', () => {
    const p = cli((_, file) => ['progress', file], facts(), [...WITH_GO, sized(707_000)]);
    expect(p.status).toBe(0);
    expect(p.text).toMatch(/^Progress: 0 of 7 merged/);
    expect(p.text).toContain('Next: ready now: PR-01, PR-07');
  });
});
