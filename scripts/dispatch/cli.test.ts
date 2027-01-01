// The command line, run as the dispatcher runs it: a facts file and the session's own record
// go in, text comes out (CUL-3367, R2 and R6). The rules are proven beside their modules;
// this proves they are wired, in the order a dispatcher reads them. A start that is held is
// proven by the line that says why: a hold nobody can read is as bad as none. Each run is a
// process of its own, so one case checks everything its run has to say.

import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { checkMessage } from '../../.claude/hooks/relayForm.ts';
import type { Facts as FactsFile } from './facts.ts';
import { FIRST, OLD, SELF, id, meterEvent, callLines, fileLine, givenBackLine, notFoundLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, SEEDED, shortenedLine, summaryLine, typedLine, webEvent } from './fixtures/record.ts';
import { REQUIRED_CHECKS, SIM_CHECK } from '../steward/checks.ts';

const REPO = path.resolve(__dirname, '../..');
const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
const ALIAS = 'Fixture go';
const [NEXT, THIRD] = ['session_01Successor', 'session_01Third'];
const NOON = '2026-12-24T18:00:00Z'; // noon in Chicago
const OFFERED = '2026-12-24T16:00:00Z';
const TYPED = '2026-12-24T16:05:00Z';
const LATER = '2026-12-24T17:30:00Z';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-cli-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
jest.setTimeout(30_000); // a busy machine takes its time to start a process

// ---- the facts file, as a dispatcher writes it ------------------------------------------

// Any shape at all may be in it: the command is what checks them.
type Facts = { [K in keyof FactsFile | 'go' | 'picks' | 'rollbacks' | 'allowlistKeys' | 'productionLib' | 'progressSince' | 'projectIssues']?: unknown };
const PROJECT = { name: `${ALIAS}: a project for the preflight`, description: PAGE, url: 'https://linear.app/projectnyx/project/fixture-go-0a1b2c3d4e5f', firstDispatch: true };
const BEGUN = { ...PROJECT, firstDispatch: false }; // more than one place, with no go
const page = (...edits: [string, string][]) => ({ ...PROJECT, description: edits.reduce((p, [from, to]) => p.replace(from, to), PAGE) });
// Another project, its page this one's under another name.
const other = (alias: string, ...edits: [string, string][]) => ({ ...page(['Fixture go', alias], ...edits), name: `${alias}: a scale for the preflight` });
const issue = (n: number, over: object = {}) => ({ id: `CUL-900${n}`, state: 'Todo', labels: [], blockedBy: [], ...over });
const issues = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`CUL-900${i + 1}`, issue(i + 1)]));
const ADDED = { ...issues, 'CUL-9001': issue(1, { createdAt: '2026-12-23T12:00:00Z' }) }; // one of them, this week
const FULL_QUEUE = Array.from({ length: 32 }, (_, i) => ({ id: `CUL-95${10 + i}`, labels: ['Waiting on PM'], projectStarted: true }));
const mainRun = (conclusion: string | null, created_at: string, head_sha = 'aaa') => ({ status: conclusion ? 'completed' : 'in_progress', conclusion, head_sha, created_at });
const facts = (over: Facts = {}): Facts => ({
  now: NOON, project: PROJECT,
  prs: [], issues, claims: [], sessions: {}, launches: [], wakes: [], updates: [],
  mainMigrations: ['supabase/migrations/149_before.sql'],
  appliedMigrations: ['before'],
  mainRuns: [mainRun(null, '2026-12-24T17:55:00Z', 'bbb'), mainRun('success', LATER)],
  updatesSince: 'all', // how far back they were read: every one, since a go must be read from its own day
  needsAction: {}, branches: [], triggers: [], checkRuns: {}, notes: [],
  ...over,
});
const headRef = (row: string) => `claude/fixture-go-pr${row}-12241606`;
const pull = (row: string, over: object = {}) => ({ number: 900 + Number(row), title: `${ALIAS} PR-${row}: x`, state: 'open', headRef: headRef(row), createdAt: TYPED, files: [`scripts/dispatch/built${row}.ts`], ...over });
const merged = (row: string, over: object = {}) => pull(row, { state: 'merged', mergedAt: '2026-12-24T17:00:00Z', ...over });
const started = (row: string, session?: string, over: object = {}) => ({ project: ALIAS, row, issue: `CUL-90${row}`, session, branch: headRef(row), at: '2026-12-24T16:06:00Z', how: 'go', ...over });
const WEIGHTS = { project: 'Weight', issue: 'CUL-8001', branch: 'claude/weight-pr01-12241606' }; // a row of another project
const launchLine = (row: string, session: string, at = '2026-12-24T16:06:00Z') => `* PR-${row} · CUL-90${row} · session ${session} · branch ${headRef(row)} · ${at} · go`;
const inState = (state: string, sessions: string[]) => Object.fromEntries(sessions.map((s) => [s, state]));
const finding = (n: number, direction: string, over: object = {}) => ({ id: `CUL-${n}`, title: `Finding ${n}`, description: `TL;DR a thing.\nDirection: ${direction}`, inProject: true, project: ALIAS, createdAt: '2026-12-23T12:00:00Z', open: true, labels: [], blocks: [], relatedTo: [], keys: [], ...over });
const SORTED = { appConfig: {}, goLives: {}, roots: [], rowOutputs: {}, lastRun: '2026-12-22T00:00:00Z' };

// A run update as Linear gives it, with every closing line; a case names the ones it is about.
const LINES = { Dispatcher: SELF, Teach: 'none', 'Check-in': 'none', Go: 'none', Paused: 'none', 'Left out': 'none', Queued: 'none', 'Read to': `${SELF} · none` };
type Lines = Partial<typeof LINES & { Successor: string }>;
const lines = (over: Lines = {}) => Object.entries({ ...LINES, ...over }).map(([k, v]) => `${k}: ${v}`);
const update = (createdAt: string, over: Lines = {}, ...launches: string[]) => ({ createdAt, body: ['**/dispatch run**', '', ...launches, '', ...lines(over)].join('\n') });
const bare = (createdAt: string) => ({ createdAt, body: '**/dispatch run**\n\nNothing new.' }); // posted by hand, with no closing lines
const pausePost = (createdAt: string, says = createdAt) => ({ createdAt, body: `**/dispatch pause** · ${ALIAS} · ${says}` });
const handedTo = (session: string, body: string) => body.replace(/^Dispatcher: .*$/m, `$&\nSuccessor: ${session}`);
const GO = `${SELF} · offer ${id(2)} · go ${id(3)} · ${TYPED}`;
// A queued row goes with its title, since the page may give its number to other work later.
const TITLES = { '01': 'The first printer', '02': 'The second printer', '05': 'The third printer', '06': 'An off path tidy', '07': 'The fourth printer' };
const queued = (row: keyof typeof TITLES, at: string) => `PR-${row} (${at} · ${TITLES[row]})`;
const AFTER_GO = { Go: GO, 'Read to': `${SELF} · ${id(3)} · ${TYPED}` }; // what an update posted after the go carries

// ---- one run ----------------------------------------------------------------------------

type Run = { session?: string | null; clock?: string | null; cwd?: string; script?: string };
let runs = 0;
// `record`: the session's own file, or null for a machine with none. The clock is the facts'
// own time unless a case is about it; null leaves the command its machine's. The zone the suite
// runs in goes along, since every hour here is Chicago's wherever that is.
function cli(args: (put: (name: string, text: string) => string, factsFile: string) => string[], f: Facts, record: string[] | null, { session = SELF, clock = f.now as string, cwd = REPO, script = path.join(__dirname, 'cli.ts') }: Run = {}) {
  const home = path.join(dir, `run-${++runs}`);
  const projects = path.join(home, '.claude', 'projects', 'repo');
  fs.mkdirSync(projects, { recursive: true });
  if (record) fs.writeFileSync(path.join(projects, 'local-1.jsonl'), `${record.join('\n')}\n`);
  const put = (name: string, text: string) => {
    fs.writeFileSync(path.join(home, name), text);
    return path.join(home, name);
  };
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script, ...args(put, put('facts.json', JSON.stringify(f)))], {
    cwd,
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH, TZ: process.env.TZ, HOME: home, CLAUDE_CODE_SESSION_ID: 'local-1', CLAUDE_CODE_REMOTE_SESSION_ID: session?.replace('session_', 'cse_'), DISPATCH_CLOCK: clock ?? undefined },
  });
  return { status: out.status, text: out.stdout, err: out.stderr, lines: out.stdout.trimEnd().split('\n') };
}
const plan = (f: Facts, record: string[] | null, run?: Run, ...flags: string[]) => cli((_, file) => ['plan', file, ...flags], f, record, run);
const progress = (f: Facts, record: string[] | null, ...flags: string[]) => cli((_, file) => ['progress', file, ...flags], f, record).text;
const checkUpdate = (text: string, f: Facts, record: string[] | null, run?: Run) => cli((put, file) => ['check-update', put('update.md', text), file], f, record, run);
const refused = (...why: string[]) => ({ status: 1, text: `REFUSED:\n${why.map((x) => ` - ${x}\n`).join('')}` });
const OK = { status: 0, text: 'OK\n' };
const closing = (text: string) => text.split('\n').filter((l) => /^ {2}(Dispatcher|Teach|Check-in|Go|Paused|Left out|Queued|Read to):/.test(l)).map((l) => l.trim());
const updateOf = (text: string) => ['**/dispatch run**', '', ...closing(text)].join('\n');
const part = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
const offerIn = (text: string) => part(text, '--- offer ---', '\n--- end offer ---').slice('--- offer ---\n'.length);
const rowsOffered = (offer: string) => [...offer.matchAll(/^\* PR-(\w+) · /gm)].map((m) => m[1]);
// The lines a run should have printed and did not, so a failure names them.
const absent = (p: { lines: string[] }, wanted: (string | RegExp)[]) => wanted.filter((w) => !p.lines.some((l) => (typeof w === 'string' ? l === w : w.test(l))));
// The look it books: the one line, or none.
const looks = (text: string) => text.split('\n').filter((l) => /^(?:Arm one check-in|Next look): /.test(l));
const arm = (at: string, clockSays: string, why: string) => [`Arm one check-in: send_later · at ${at} (${clockSays} CT) · message "/dispatch wake · ${ALIAS} · check-in" · ${why}`];
const board = (text: string, line: string) => new RegExp(`^\\* \\*\\*${line}:\\*\\* (.*)$`, 'm').exec(text)?.[1];

// ---- a repository of its own ------------------------------------------------------------

// What the command reads from the repository it runs in: the two lists of flags, a server
// function with the one file of lib/ it runs, the ledger of the merges that were undone, and
// whether the first public build has shipped.
const LEDGER = 'scripts/steward/rollbacks.json';
const GATE = 'scripts/steward/selfMerge.ts';
const gate = (shipped = false) => `export const PUBLIC_BUILD_SHIPPED = ${shipped}; // the first one\n`;
const YES_FILE = 'scripts/dispatch/go.ts'; // where the PM's yes to going on after it is written
const RENEWED = "export const ONE_GO_AFTER_PUBLIC: { on: string; issue: string } | null = { on: '2026-12-20', issue: 'CUL-9900' };\n";
const CODE: Record<string, string> = {
  [GATE]: gate(),
  ...Object.fromEntries(['lib/appConfig.ts', 'supabase/functions/_shared/engineFlags.ts'].map((f) => [f, fs.readFileSync(path.join(REPO, f), 'utf8')])),
  'supabase/functions/print/index.ts': "import { ink } from '../../../lib/ink.ts';\n",
  'lib/ink.ts': "export const ink = 'blue';\n",
};
const NOTHING = '{ "rollbacks": [] }';
const git = (cwd: string, args: string[], input = '') => {
  const who = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test' };
  return execFileSync('git', args, { cwd, env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...who }, encoding: 'utf8', input }).trim();
};
// `main`: the ledger on the main it last fetched. `tree`: the one in its own files. `ahead`: the
// one on the main of the repository it was cloned from, which it has not fetched yet. `without`:
// a file it does not have. `shipped`: the first public build is out, by main or by its own files, or
// by main with the PM's yes beside it.
function checkout({ main, tree, ahead, without, shipped }: { main?: string; tree?: string; ahead?: string; without?: string; shipped?: true | 'here' | 'renewed' }): string {
  const root = fs.mkdtempSync(path.join(dir, 'root-'));
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  for (const [rel, text] of Object.entries(CODE)) if (rel !== without) put(rel, text);
  if (tree !== undefined) put(LEDGER, tree);
  if (shipped === 'here') put(GATE, gate(true));
  git(root, ['init', '--quiet']);
  const commit = (at: string, ref: string, text: string) => {
    for (const [rel, body] of [[LEDGER, text], [GATE, gate(shipped === true || shipped === 'renewed')], ...(shipped === 'renewed' ? [[YES_FILE, RENEWED]] : [])]) git(at, ['update-index', '--add', '--cacheinfo', `100644,${git(at, ['hash-object', '-w', '--stdin'], body)},${rel}`]);
    git(at, ['update-ref', ref, git(at, ['commit-tree', git(at, ['write-tree']), '-m', 'the ledger'])]);
  };
  if (main !== undefined) commit(root, 'refs/remotes/origin/main', main);
  if (ahead !== undefined) {
    const origin = fs.mkdtempSync(path.join(dir, 'origin-'));
    git(origin, ['init', '--quiet']);
    commit(origin, 'refs/heads/main', ahead);
    git(root, ['remote', 'add', 'origin', origin]);
  }
  return root;
}

// ---- what was said ------------------------------------------------------------------------

// The session prints the kickoff's offer, as the command line gave it, and the PM answers.
const HELLO = saidLine(1, '2026-12-24T15:59:00Z', 'Reading the page.', FIRST);
const kickoff = plan(facts(), [HELLO]);
const OFFER = offerIn(kickoff.text);
const SAID = `Here is where the project stands.\n\n${OFFER}`;
const said = saidLine(2, OFFERED, SAID);
const reads = (go = phoneEvent(3, TYPED, 'Go project')) => readLines(SELF, saidEvent(2, OFFERED, SAID), go);
const UNPROVEN = [HELLO, said, typedLine(3, TYPED, 'Go project')];
const WITH_GO = [...UNPROVEN, ...reads()];
// No go, and PR-01 picked by "go 01". That is more than two hours ago at noon, so it waits out
// everything a covered row waits out.
const EARLY = '2026-12-24T15:59:30Z';
const QUEUED = [HELLO, typedLine(7, EARLY, 'go 01')];
// A session this one opened. Its row, issue and branch are in the call, as dispatch writes it.
const made = (session: string, at: string, row?: string, alias = ALIAS) =>
  callLines('create_session', row ? { prompt: `/dispatch child · ${alias} PR-${row}\n\nYour spec is CUL-90${row}.`, tags: [`dispatch:${alias.toLowerCase().replace(' ', '-')}`], outcome_branch: headRef(row) } : { prompt: `/dispatch ${PROJECT.name}` }, { id: session, created_at: at }, at);

const STARTS_BOTH = '\nStart now, no word needed: PR-01, PR-07\n';
const STARTS_01 = '\nStart now, no word needed: PR-01\n';
const HELD_01 = '\nStart now: none\nReady, and held by the lines above: PR-01 (picked)\n';
const pausedAt = (at: string, words = 'pause') => `\n Paused: you paused it (${at}${words && `, with "${words}"`}); `;
const RED = 'main is broken: its newest finished CI run says failure at abcdef123';
const RED_ENDS = `${RED}. It starts again by itself once a CI run on main passes; "go" and its number starts one row now`;
const ASKS_AGAIN = '"go project" starts it again (you paused it 12/24)';
const ASKS_ONE = '"go" and its number starts a row (you paused it 12/24)'; // where no go can count
// Why a look is booked.
const [NOW_STARTED, WAITS] = ['in case a session started now says nothing', 'rows wait, and what they wait for may end without a word here'];
const NOT_YET = 'No offer: what is not read or not settled above comes first. Then run plan again.';

describe('one go, from the offer to the next session', () => {
  it('with no go it offers the project last, as the one thing asked, and starts nothing', () => {
    expect(kickoff.status).toBe(0);
    expect(kickoff.text).toContain('\nOne go: none\n');
    expect(kickoff.text).not.toMatch(/Start now/);
    expect(kickoff.text).toContain('\nProposed, each needing a pick (rank order): PR-01\nRecommended: the offer at the end, and nothing beside it\n');
    expect(kickoff.text).toContain('\n PR-01  The first printer  · build\n    on the path. Asks you ≈ 1: the pick.\n    routine · kept: none\nReady but over the cap, each needing a pick: PR-06, PR-07\n');
    expect(absent(kickoff, ['Idle children: none', 'Memory against GitHub: agrees', 'Board (digest; parses):'])).toEqual([]);
    expect(board(kickoff.text, 'Needs you')).toBe('"go project", to start its rows');
    expect(looks(kickoff.text)).toEqual([]); // the PM's go is what wakes it
    expect(kickoff.lines.at(-1)).toBe('--- end offer ---');
    expect(OFFER).toMatch(/^\*\*Go project · Fixture go\*\* · https:/);
    expect(rowsOffered(OFFER)).toEqual(['01', '02', '03', '04', '05', '07']);
    expect(kickoff.text).toContain('\nClosing lines for an update (none is due for these alone):\n');
    expect(closing(kickoff.text)).toEqual(lines());
  });

  it('a typed go is found, starts nothing until the platform\'s copies are read, and is posted at once all the same', () => {
    const p = plan(facts(), UNPROVEN).text;
    expect(p).toContain(`\nOne go: found, not checked yet. Make these reads, then run plan again; nothing starts under it before that:\n get_event · session_id ${SELF} · event_uuid ${id(2)}\n get_event · session_id ${SELF} · event_uuid ${id(3)}\n`);
    // Nor is it asked for again, or a pick in its place.
    expect(p).not.toMatch(/Start now|--- offer ---/);
    expect(board(p, 'Needs you')).toBe('nothing');
    expect(p).toContain('\nClosing lines for an update (one is due now, whatever else this run did: Go changed):\n');
    expect(closing(p)).toEqual(lines(AFTER_GO));
  });

  it('typed on a phone and proven, it starts every ready row, a first run included', () => {
    const p = plan(facts(), WITH_GO);
    expect(p.status).toBe(0);
    expect(p.lines.slice(1, 5)).toEqual([
      `One go: typed ${TYPED} in ${SELF}, covering 6 rows`,
      ' Note: the weekly usage meters were not read: list_events on this session, kinds ["rate_limit_event"], limit 100; none in it, the same with before_id set to its first_id',
      'Start now, no word needed: PR-01, PR-07',
      ' PR-01  The first printer  · build',
    ]);
    expect(p.text).toMatch(/\nProposed, each needing a pick \(rank order\): PR-06\n[^]*\n PR-06 {2}An off-path tidy {2}· build\n {4}off the path \(never recommended, and on no go\)/);
    expect(board(p.text, 'Next')).toMatch(/^PR-01 \(starts by itself\); PR-07 \(starts by itself\); PR-06 \(proposed\); /);
    expect(p.text).not.toMatch(/--- offer ---|the one this chat showed last/);
    expect(p.text).toContain(`\n${arm('2026-12-24T19:30:00Z', 'Dec 24 13:30', NOW_STARTED)[0]}\nClosing lines for an update (`);
    expect(closing(p.text)).toEqual(lines(AFTER_GO));
  });

  it('typed on the web while the session was working, and kept by the platform under another id, it is looked for in the session\'s own list', () => {
    const record = [HELLO, said, queuedLine(3, TYPED, 'go project'), ...readLines(SELF, saidEvent(2, OFFERED, SAID)), ...notFoundLines(SELF, 3)];
    expect(plan(facts(), record).lines).toContain(` list_events · session_id ${SELF} · kinds ["user"] · limit 40 (the platform keeps the message under another id)`);
    const list = callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40 }, { data: [webEvent(77, '2026-12-24T16:05:20Z', 'go project')], has_more: false }, '2026-12-24T17:50:00Z');
    const p = plan(facts(), [...record, ...list]).text;
    expect(p).toContain(STARTS_BOTH);
    expect(closing(p)).toContain(`Go: ${SELF} · offer ${id(2)} · go ${id(77)} · ${TYPED}`);
  });

  it('typed after the facts were read, it counts by the machine\'s clock and is never asked for twice', () => {
    const p = plan(facts({ now: '2026-12-24T16:04:00Z', mainRuns: [mainRun('success', '2026-12-24T15:50:00Z')] }), WITH_GO, { clock: '2026-12-24T16:06:00Z' }).text;
    expect(p).toContain(STARTS_BOTH);
    expect(p).not.toContain('--- offer ---');
    expect(looks(p)).toEqual(arm('2026-12-24T17:36:00Z', 'Dec 24 11:36', NOW_STARTED));
  });

  it('when a row merges, however GitHub writes it, the next ones start with no second word, each with what it will ask', () => {
    // The two newest sessions landed an issue with no row, which only its branch tells: neither
    // ended with nothing. Nor is any session here sent to be read for a prompt.
    const single = (n: string, minute: string) => started(`CUL-90${n}`, `s${n}`, { issue: `CUL-90${n}`, branch: `claude/fixture-go-adhoc-122416${minute}`, at: `2026-12-24T16:${minute}:00Z` });
    const [door, lamp] = [single('88', '10'), single('89', '11')];
    const p = plan(facts({
      prs: [merged('01', { state: 'closed' }), merged('07', { state: 'MERGED' }), merged('88', { title: 'The door sticks', headRef: door.branch }), merged('89', { title: 'The lamp flickers', headRef: lamp.branch })],
      launches: [...['01', '06', '07'].map((r) => started(r, `s${r}`)), door, lamp],
      sessions: { ...inState('completed', ['s01', 's07', 's88', 's89']), s06: 'working' },
    }), WITH_GO).text;
    expect(p).toContain('\nStart now, no word needed: PR-02, PR-03, PR-04\n');
    expect(p).toMatch(/\n PR-03 {2}Vomit escalation wording {2}· build\n.*\n {4}routine · kept: stakes\n/);
    expect(p).toMatch(/\n PR-04 .*\n.*\n {4}plan-gated: migration · kept: stakes · ⚠ migration\n/);
    expect(p).toContain('\nPermission prompts (Needs you): none\n');
    expect(p).not.toMatch(/\n PR-0[17] — /); // a merged row waits for nothing
  });

  it('the next session starts rows by the same two messages, past a newer update posted before its reads were made', () => {
    const theirs = readLines(OLD, saidEvent(2, OFFERED, OFFER), webEvent(3, TYPED, 'go project', OLD));
    const p = plan(facts({ updates: [update('2026-12-24T16:40:00Z'), update('2026-12-24T16:30:00Z', { Go: `${OLD} · offer ${id(2)} · go ${id(3)}` })] }), [HELLO, ...theirs]).text;
    expect(p).toContain(`\nOne go: typed ${TYPED} in ${OLD}, covering 6 rows\n`);
    expect(p).toContain(STARTS_BOTH);
  });
});

describe('what stands in for a go, and does not', () => {
  it('not a go or a pick written into the facts file, nor a message another session sent', () => {
    const p = plan(facts({ go: { session: SELF, offer: id(2), go: id(3), at: TYPED, rows: [{ row: '01', what: 'The first printer' }] }, picks: { '07': { at: TYPED, fresh: true } } }), [...UNPROVEN, ...reads(webEvent(3, TYPED, 'Go project', SELF, SEEDED))]).text;
    expect(p).toMatch(/\nOne go: none \(its go .* was not typed \(mcp_create_session\)\)\n/);
    expect(p).not.toMatch(/Start now/);
    // Nor does either reach the plan.
    expect(p).toContain('\nProposed, each needing a pick (rank order): PR-01\n');
  });

  it('with no record there is no go and no offer, and only the rows the dispatcher says were picked start', () => {
    // Nor does this machine know its session's id, so the dispatcher gives that too.
    const p = plan(facts({ project: BEGUN, picked: { 7: LATER }, dispatcher: SELF }), null, { session: null });
    expect(p.status).toBe(0);
    expect(p.text).toContain("One go: this session's own record was not read, so none can be found or offered here. Every row needs a typed pick; tell the PM.");
    expect(p.text).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-01, PR-06\nRecommended (on the path): PR-01\n');
    expect(p.text).not.toContain('--- offer ---');
    expect(p.text).not.toContain('Read again:'); // it cannot tell, so it does not say
    expect(closing(p.text)).toEqual(lines({ Queued: queued('07', LATER) }));
  });

  // The switch is a line of code on main, which this session's own checkout may be older than.
  it('after the first public build no go counts, out loud, and a pause typed then still holds', () => {
    const cwd = checkout({ main: NOTHING, tree: NOTHING, shipped: true });
    const p = plan(facts(), [...WITH_GO, typedLine(8, LATER, 'pause')], { cwd }).text;
    expect(p).toContain(`\nOne go: ended with the first public build, so every row needs the PM's pick until they say otherwise.${pausedAt(LATER)}"go" and its number starts one row\n`);
    expect(p).not.toMatch(/Start now|--- offer ---|"go project"/);
    expect(board(p, 'Needs you')).toBe(`${ASKS_ONE}; a pick: PR-01`);
    expect(closing(p)).toContain(`Paused: ${LATER}`);
    // Where main says it has not, this checkout's own copy changes nothing.
    expect(plan(facts(), WITH_GO, { cwd: checkout({ main: NOTHING, tree: NOTHING, shipped: 'here' }) }).text).toContain(STARTS_BOTH);
    // Nor does a build that shipped with the PM's yes to going on, written there.
    expect(plan(facts(), WITH_GO, { cwd: checkout({ main: NOTHING, tree: NOTHING, shipped: 'renewed' }) }).text).toContain(STARTS_BOTH);
  });
});

// The next dispatcher knows the go, the pause and the rows taken out from these lines alone.
describe('an update carries the lines this run printed, or does not go out', () => {
  it('with another dispatcher, lesson, check-in, go, pause, row left out or row queued', () => {
    const record = [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'skip 01, 07'), typedLine(9, LATER, 'pause')]; // PR-01 has merged since
    const f = facts({ prs: [merged('01')], launches: [started('01', 's1')], sessions: { s1: 'completed' } });
    const printed = closing(plan(f, record).text);
    expect(printed).toEqual(lines({ Go: GO, Paused: LATER, 'Left out': 'PR-07 (2026-12-24T17:00:00Z)', 'Read to': `${SELF} · ${id(9)} · ${LATER}` }));
    expect(checkUpdate(['**/dispatch run**', '', ...printed].join('\n'), f, record)).toMatchObject(OK);
    const changed = update(NOON, { Dispatcher: NEXT, Teach: 'PR-03', 'Check-in': '2026-12-24T19:00:00Z', Queued: 'PR-03', 'Read to': AFTER_GO['Read to'] }).body;
    expect(checkUpdate(changed, f, record)).toMatchObject(refused(...printed.map((l) => `${l.split(':')[0]}: is not the line plan printed ("${l}")`)));
  });

  it('with a go nobody proved, or a line that hands the project on', () => {
    const text = handedTo(NEXT, update(NOON, { Go: GO }).body);
    expect(checkUpdate(text, facts(), [HELLO])).toMatchObject(refused('Successor: this chat keeps the project to its end (step 9.7)', 'Go: is not the line plan printed ("Go: none")'));
  });

  it('without the line of each session started since the last one, its own row on it, or with one nobody started', () => {
    const at = '2026-12-24T18:05:00Z';
    // Three more this one started need no line: one an update lists already, one older than the
    // updates that were read, and one for another project.
    const older = [...made('session_06', '2026-12-24T16:10:00Z', '06'), ...made('session_07', '2026-12-24T16:20:00Z', '07'), ...made('session_99', at, '01', 'Weight')];
    const record = [...WITH_GO, ...older, ...made('session_01', at, '01'), ...made('session_02', at, '02')];
    const f = facts({ launches: [started('04', 'session_04')], updates: [update('2026-12-24T16:30:00Z', AFTER_GO, launchLine('07', 'session_07', '2026-12-24T16:20:00Z')), update('2026-12-24T16:12:00Z', AFTER_GO)] });
    const post = (...launches: string[]) => checkUpdate(update(at, AFTER_GO, ...launches).body, f, record, { clock: '2026-12-24T18:06:00Z' });
    const [first, second] = [launchLine('01', 'session_01', at), launchLine('02', 'session_02', at)];
    expect(post(first, second, launchLine('04', 'session_04'))).toMatchObject(OK); // the last from another chat, by the facts
    expect(post(first.replace('PR-01', 'PR-07'), launchLine('03', 'session_03', at))).toMatchObject(refused(
      'the launch line for session_03: nothing here says that session was started (one that was goes into `launches` first)',
      `the launch line for session_01 says PR-07 on ${headRef('01')}, and it was started for PR-01 on ${headRef('01')}`,
      `no launch line for session_02, started here at ${at} for PR-02`,
    ));
    // A machine without its record cannot tell, so it does not say.
    expect(checkUpdate(update(NOON, {}, launchLine('03', 'session_03')).body, facts({ dispatcher: SELF }), null)).toMatchObject(OK);
  });
});

describe('what holds a start, with a go or with none', () => {
  it('nothing in the way: a row picked this morning starts', () => {
    expect(plan(facts(), QUEUED).text).toContain('\nStart now, no word needed: PR-01 (picked)\n');
  });

  const again = 'make step 1\'s reads again, with `now` from `date -u`';
  it.each<[string, Facts, string, string[], string?, string?]>([
    ['facts ahead of the machine\'s clock', {}, `the facts' time, ${NOON}, is ahead of this machine's (2026-12-24T17:57:00Z): ${again}`, QUEUED, '2026-12-24T17:57:00Z', `REFUSED: the stamp ${NOON} is ahead of the clock (2026-12-24T17:57:00Z)`],
    ['facts with no time at all', { now: undefined }, `when the facts were read (\`now\` is "undefined"): ${again}`, QUEUED],
    // Read as the oldest there is, it would let the "take over" typed before it bring the project back.
    ['an update with no time, which hands the project over', { updates: [{ body: update(NOON, { Dispatcher: NEXT }).body }] }, 'an update as `{ body, createdAt }`, its time as Linear gives it ("undefined")', [...QUEUED, typedLine(8, OFFERED, 'take over')]],
  ])('%s', (_, over, says, record, clock = NOON, its = 'parses') => {
    const p = plan(facts(over), record, { clock }).text;
    expect(p).toContain(`\n Not read, so nothing starts yet: ${says}\n`);
    expect(p).toContain(HELD_01);
    expect(p).toContain(`\nBoard (digest; ${its}):\n`);
  });

  it('every fact nobody read is printed, so none is found out only when the one before it is settled, and no list goes out', () => {
    const p = plan(facts({
      updates: undefined, mainRuns: undefined,
      prs: [pull('10', { number: 910, headRef: 'claude/another', files: undefined }), merged('04', { state: 'landed' })],
      launches: [started('07', 's7'), started('06', 's6'), started('01', 'w1', WEIGHTS)], sessions: { s7: 'blocked', w1: 'working' },
      claims: [{ issue: 'CUL-9003', branch: headRef('03'), at: '2026-12-24T16:10:00Z', released: false }],
      project: page(['**Critical path:**', '**Never at the same time:** the printers take turns\n\n**Critical path:**']),
    }), [...QUEUED, ...callLines('create_session', { prompt: 'Fix the printer.', tags: ['dispatch:fixture-go'] }, { id: 's9', created_at: LATER }, LATER)]);
    expect(p.lines.filter((l) => l.startsWith(' Not read')).map((l) => l.replace(' Not read, so nothing starts yet: ', ''))).toEqual([
      expect.stringMatching(/^pull request #904: .*"landed"/),
      expect.stringMatching(/^the project's posted updates\b.*`updates`/),
      expect.stringMatching(/^which session CUL-9003 was claimed for on claude\/fixture-go-pr03-12241606, .*`session`/),
      expect.stringMatching(/^which row s9 was started for\b.*`launches`/),
      expect.stringMatching(/^what these sessions are doing: s6 \(Fixture go PR-06\) .*`sessions`/),
      expect.stringMatching(/^the changed files of #910 .*`files`/),
      expect.stringMatching(/^the page of each project with work in flight here: Weight PR-01 .*`others`/),
      expect.stringMatching(/^an order rule on the page: "the printers take turns"/),
      expect.stringMatching(/^main's newest finished CI run\b.*`mainRuns`/),
      expect.stringMatching(/^whether these sessions sit on a prompt: s7, s6 .*`needsAction`/),
    ]);
    expect(p.text).toContain(HELD_01);
    expect(p.text).toContain('\n not read for s7, s6: add each to needsAction from get_session\n');
    expect(board(p.text, 'Next')).toMatch(/^PR-01 \(ready, and held\)/);
    // One of those sessions may be building a row the list would offer.
    expect(p.lines.at(-1)).toBe(NOT_YET);
  });

  // CUL-3228: no row holds it any more, so the Board said "Needs you: nothing".
  // CUL-3703: Record's Board held twelve of these, and the PM was told to ignore it.
  it('one whose old title or last words ask for what is done is on no line', () => {
    const f = { prs: [merged('01')], mainMigrations: ['140_a.sql'], launches: [started('01', 's1')], titles: { s1: 'Needs you · merge #901 · Fixture PR-01' } };
    for (const x of [{ sessions: { s1: 'review_ready' }, needsAction: { s1: null } }, { sessions: { s1: 'blocked' }, needsAction: { s1: 'type `apply 140` in dispatch' } }]) {
      const over = plan(facts({ ...f, ...x }), WITH_GO);
      expect(over.text).not.toContain('Asked after its row merged');
      expect(over.text).toContain('\nPermission prompts (Needs you): none\n');
      expect(board(over.text, 'Needs you')).not.toMatch(/PR-01/);
      expect(progress(facts({ ...f, ...x }), WITH_GO)).not.toContain('its session asks');
    }
    // Another file of that number is still to be applied.
    const twin = { ...f, prs: [merged('01'), pull('07', { files: ['supabase/migrations/140_b.sql'] })], sessions: { s1: 'blocked' }, needsAction: { s1: 'type `apply 140` in dispatch' } };
    expect(plan(facts(twin), WITH_GO).text).toContain('type `apply 140` in dispatch');
    // A bare title over a session that said it merged is over too.
    const ruling = { ...f, titles: { s1: 'Needs you · ruling · Fixture PR-01' }, sessions: { s1: 'completed' }, needsAction: { s1: null } };
    expect(plan(facts({ ...ruling, wakes: [] }), WITH_GO).text).toContain('Asked after its row merged');
    expect(plan(facts({ ...ruling, wakes: [{ session: 's1', kind: 'merged', at: '2026-12-24T17:40:00Z' }] }), WITH_GO).text).not.toContain('Asked after its row merged');
  });

  // CUL-3703: eight of Record's 121 merges said nothing of who approved them, and nothing noticed.
  it('a merge that does not say who approved it is named, with one note to its session', () => {
    const SHA = 'a'.repeat(40);
    const of = (over: Facts, pr: object = {}, record = WITH_GO) => plan(facts({ prs: [merged('01', { mergedAt: '2026-12-24T17:30:00Z', body: 'Built.', ...pr })], launches: [started('01', 's1')], sessions: { s1: 'completed' }, needsAction: { s1: null }, titles: { s1: 'One' }, headShas: { 901: SHA }, notes: [], ...over }), record).text;
    const NONE = ' - #901 merged and no `Merged by:` line says who approved it';
    const NOTE = `/dispatch note · PR-01 · #901 merged at aaaaaaa and its description has no Merged by line`;
    expect(of({})).toContain(`${NONE}: send_message to s1, once:\n    ${NOTE}\n`);
    expect(checkMessage(NOTE)).toBe(null);
    // Sent once, and to nobody who is gone. A note about its checks, for the same commit, is another one.
    expect(of({ sessions: { s1: 'gone' } })).toContain(`${NONE}\n`);
    const sent = callLines('list_events', { session_id: 's1', message: NOTE }, 'ok', LATER).map((l) => l.replace('__list_events', '__send_message'));
    expect(of({}, {}, [...WITH_GO, ...sent])).toContain(`${NONE}\n`);
    expect(of({ notes: [{ session: 's1', sha: SHA, at: LATER }] })).toContain(NOTE);
    for (const who of ['session gate (self-merge: open)', 'PM word, typed in session_01A']) expect(of({}, { body: `x\n\nMerged by: ${who} · at ${SHA}\n` })).not.toContain('Merged by');
    // For another commit it says nothing of this one.
    expect(of({}, { body: `Merged by: session gate (self-merge: open) · at ${'b'.repeat(40)}` })).toContain(NONE);
    expect(of({}, { body: undefined })).toContain(' - not read, so nobody knows who approved #901');
    expect(of({ headShas: {} })).toContain(' - not read, so nobody knows who approved #901');
    // One of a day ago was named by the runs since. One from before the last update still is.
    const old = { mergedAt: '2026-12-22T17:00:00Z' };
    const post = (at: string) => ({ updates: [update(at, AFTER_GO)] });
    expect(of(post('2026-12-23T00:00:00Z'), old)).not.toContain('says who approved it');
    expect(of(post('2026-12-22T16:00:00Z'), old)).toContain(NONE);
  });

  it('a session that asks after its row merged is on the Board, and holds nothing', () => {
    const f = { prs: [merged('01')], launches: [started('01', 's1')], sessions: { s1: 'review_ready' }, titles: { s1: 'The first printer' } };
    const p = plan(facts({ ...f, needsAction: { s1: 'Needs your ruling: A or B?' } }), WITH_GO);
    expect(p.text).toContain('\nAsked after its row merged (Needs you):\n PR-01 — "Needs your ruling: A or B?" in "The first printer" (s1)\n');
    expect(board(p.text, 'Needs you')).toMatch(/^PR-01 merged, and its session asks: "Needs your ruling: A or B\?" \("The first printer"\)/);
    const quiet = plan(facts({ ...f, needsAction: { s1: null } }), WITH_GO);
    expect(quiet.text).not.toContain('Asked after its row merged');
    expect(quiet.text).not.toMatch(/nobody (?:knows|has read) whether/);
    // One nobody read is said on the Board too, never left as "nothing".
    expect(board(plan(facts({ ...f, needsAction: {} }), WITH_GO).text, 'Needs you')).toContain('perhaps an answer: nobody has read whether s1 asks something after its row merged');
    const starts = (t: string) => t.split('\n').filter((l) => l.startsWith('Start now'));
    expect(starts(p.text)).toEqual(starts(quiet.text));
    expect(progress(facts({ ...f, needsAction: { s1: 'Needs your ruling: A or B?' } }), WITH_GO)).toContain('PR-01 merged, and its session asks');
  });

  it('every stop is printed, a frozen session by the name of its chat, beside words nobody can place', () => {
    const p = plan(facts({
      mainRuns: { workflow_runs: [mainRun('failure', LATER, 'abcdef1234')] }, // as GitHub gives them
      launches: [started('07', 's7')], sessions: { s7: 'blocked' }, needsAction: { s7: 'Approve or deny Bash' }, titles: { s7: 'The fourth printer' },
    }), [...QUEUED, typedLine(8, LATER, 'pause'), typedLine(9, '2026-12-24T17:31:00Z', 'can we wait with that one')]);
    expect(p.text).toContain('\nNot settled, so nothing starts, and no offer and no update goes out before it is:\n "can we wait with that one" (2026-12-24T17:31:00Z): ');
    expect(p.text).toContain(pausedAt(LATER));
    expect(p.text).toContain(`\n Paused: ${RED_ENDS}\n`);
    expect(p.text).toContain('\n Paused: a session is frozen: PR-07 — a permission prompt: "Approve or deny Bash" in "The fourth printer" (s7); open that session and answer it\n');
    expect(p.text).toContain(HELD_01);
    expect(p.text).not.toContain(' Not read'); // the words are said once, above
    expect(board(p.text, 'Needs you')?.startsWith(`${ASKS_AGAIN}; paused: main is broken: `)).toBe(true);
    expect(board(p.text, 'Needs you')?.match(/PR-07/g)).toHaveLength(1);
    expect(p.lines.at(-1)).toBe(NOT_YET);
  });

  // The PM would answer the offer and see nothing start.
  it('with no go, a broken main is said for the offer that goes out all the same', () => {
    const p = plan(facts({ mainRuns: [mainRun('failure', LATER, 'abcdef1234')] }), [HELLO]).text;
    expect(p).toContain('\nOne go: none\n Note: main is broken: its newest finished CI run says failure at abcdef123. A go would start nothing before that is fixed: say so with the offer\n');
    expect(offerIn(p)).toBe(OFFER);
  });

  it('the night, by the machine\'s clock, until a minute that is this project\'s own; a row picked just now does not wait', () => {
    // 9:55 PM in the facts, 10:05 PM on the machine. The other project's rows start at 07:30.
    const early = { project: 'Early', issue: 'CUL-8001', branch: 'claude/early-pr01-12241606' };
    const f = facts({ now: '2026-12-25T03:55:00Z', project: BEGUN, others: [other('Early')], launches: [started('01', 'w1', early)], sessions: { w1: 'working' } });
    const p = plan(f, [...QUEUED, typedLine(8, '2026-12-25T03:50:00Z', 'go 07')], { clock: '2026-12-25T04:05:00Z' }).text;
    expect(p).toContain(' · facts as of 2026-12-25T03:55:00Z ('); // how old they are is there to see
    expect(p).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p).toContain('\nReady, held for the night (10 PM to 7 AM): PR-01 (picked)\n');
    expect(p).toContain('\nArm one check-in: send_later · at 2026-12-25T13:31:00Z (Dec 25 07:31 CT) · message "/dispatch wake · Fixture go · check-in" · ');
    expect(board(p, 'Next')).toMatch(/PR-01 \(starts in the morning\).*PR-07 \(starts by itself\)|PR-07 \(starts by itself\).*PR-01 \(starts in the morning\)/);
  });

  it('a session that waits for an answer holds its own row, and nothing else', () => {
    const p = plan(facts({ launches: [started('01', 's1')], sessions: { s1: 'blocked' }, needsAction: { s1: 'Rule the plan: (a) or (b)' } }), WITH_GO).text;
    expect(p).toContain('\nStart now, no word needed: PR-07\n');
    // Its row is taken, however old the claim, and is under Needs you, never offered again.
    expect(p).toContain(' PR-01 — waiting for your answer in its session (s1, since 2026-12-24T16:06:00Z)');
    expect(board(p, 'Needs you')).toBe('PR-01 (an answer in its session, since 12/24)');
    expect(p).not.toMatch(/Proposed[^\n]*PR-01/);
  });

  it('two sessions in a row that ended with nothing, and a weekly meter that runs out early', () => {
    const resets = Date.parse('2026-12-28T18:00:00Z') / 1000; // three days gone, four to go
    const meter = callLines('list_events', { session_id: SELF, kinds: ['rate_limit_event'] }, { data: [meterEvent('2026-12-24T17:50:00Z', 0.6, resets)] });
    const f = facts({ launches: [started('01', 's1'), started('07', 's7', { at: '2026-12-24T16:07:00Z' })], sessions: { s1: 'failed', s7: 'completed' } });
    const p = plan(f, [...WITH_GO, ...meter]).text;
    expect(p).toContain('\n Paused: two sessions in a row ended with nothing: PR-07 (s7), PR-01 (s1); "go project" starts it again, and "go" and its number one row\n');
    expect(p).toMatch(/\n Paused: the weekly usage meter runs out before it resets \(60% used, on pace for 140%\)/);
    expect(p).not.toMatch(/Start now, no word|\n Note:/);
    // It goes on the project's page, where anything between < and > would vanish.
    expect(board(p, 'Needs you')).not.toContain('<');
  });

  it('two that ended with nothing bring the offer back, and the go typed under it starts their rows again', () => {
    const f = facts({ launches: [started('01', 's1'), started('07', 's7', { at: '2026-12-24T16:07:00Z' })], sessions: { s1: 'failed', s7: 'completed' }, needsAction: { s1: null, s7: null } });
    const stopped = plan(f, WITH_GO).text;
    expect(stopped).toContain('\nStart now: none\n');
    const offer = offerIn(stopped);
    expect(rowsOffered(offer)).toEqual(['01', '02', '03', '04', '05', '07']);
    const [printed, answered] = ['2026-12-24T17:20:00Z', LATER];
    const p = plan(f, [...WITH_GO, saidLine(5, printed, offer), typedLine(6, answered, 'go project'), ...readLines(SELF, saidEvent(5, printed, offer), webEvent(6, answered, 'go project'))]).text;
    expect(p).toContain(`\nOne go: typed ${answered} in ${SELF}, covering 6 rows\n`);
    expect(p).toContain(STARTS_BOTH);
    expect(p).not.toMatch(/\n Paused:|--- offer ---/);
  });

  // One an older update holds may have started the very row, and nothing else here would say so.
  it('updates not read back to where the go or the oldest pick begins', () => {
    const asked = (from: string, what: string) => `\n Not read, so nothing starts yet: the project's run updates back to ${from}, where ${what} begins (in \`updatesSince\`, the time they were read back to, or "all")\n`;
    expect(plan(facts({ updatesSince: '2026-12-24T16:02:00Z' }), WITH_GO).text).toContain(asked(OFFERED, 'this go')); // between its list and its go
    const pick = plan(facts({ updatesSince: undefined }), QUEUED).text;
    expect(pick).toContain(asked(EARLY, 'the oldest pick'));
    expect(pick).not.toContain('newest run update'); // back to there, the newest is among them
    expect(plan(facts({ updatesSince: OFFERED }), WITH_GO).text).toContain(STARTS_BOTH);
  });

  // "skip 02", typed in a chat that is gone, stands in its last update and nowhere else.
  it('the newest update, where nothing here says what the PM asked for before', () => {
    const NEWEST = "\n Not read, so nothing starts yet: the project's newest run update, which carries what the PM took out or paused before now (in `updates`, with how far back they were read in `updatesSince`, \"all\" where it has none)\n";
    for (const since of [undefined, OFFERED]) {
      const p = plan(facts({ updatesSince: since }), [HELLO]).text;
      expect(p).toContain(NEWEST);
      expect(p).not.toContain('--- offer ---');
    }
    for (const read of [{}, { updatesSince: undefined, updates: [bare(OFFERED)] }]) {
      const p = plan(facts(read), [HELLO]).text;
      expect(p).not.toContain('newest run update');
      expect(p).toContain('--- offer ---');
    }
    // A progress post carries none of it.
    expect(plan(facts({ updatesSince: undefined, updates: [{ createdAt: OFFERED, body: '**/dispatch progress**\n\nProgress: 0 of 7 merged' }] }), [HELLO]).text).toContain(NEWEST);
  });

  it('whether the first public build has shipped, where main cannot say', () => {
    const p = plan(facts(), WITH_GO, { cwd: checkout({ tree: NOTHING, without: GATE }) }).text;
    expect(p).toContain('\n Not read, so nothing starts yet: whether the first public build has shipped, which ends every go (`PUBLIC_BUILD_SHIPPED`, in scripts/steward/selfMerge.ts on main)\n');
    expect(p).toContain('\nStart now: none\nReady, and held by the lines above: PR-01, PR-07\n');
  });
});

describe('a pause', () => {
  const POSTED = update('2026-12-24T16:30:00Z', AFTER_GO);
  const theirs = OFFER.split('fixture-go-0a1b2c3d4e5f').join('weight-5e4d3c2b1a0f').split(ALIAS).join('Weight');
  it.each<[string, Facts, string[], string?]>([
    ['typed here, past an older one the go lifted', { updates: [POSTED, pausePost(OFFERED)] }, [typedLine(8, LATER, 'Hold it.')]],
    ['typed here, with another project\'s list shown since', { updates: [POSTED] }, [typedLine(8, LATER, 'Hold it.'), saidLine(9, '2026-12-24T17:40:00Z', theirs)]],
    // The session that posts it writes the hour itself, and one in Chicago's would come before the go.
    ['posted from another session, with the wrong hour in its words', { updates: [pausePost(LATER, '2026-12-24T11:30:00Z'), POSTED] }, []],
    // Written so nobody can date it, it stands from the update that says it, on this run and the next.
    ['carried in words that are no time', { updates: [update('2026-12-24T17:40:00Z', { ...AFTER_GO, Paused: 'this evening' })] }, [], '2026-12-24T17:40:00Z'],
  ])('%s, holds a proven go, and the list this chat showed last is not printed again', (_, over, typed, at = LATER) => {
    const p = plan(facts(over), [...WITH_GO, ...typed]).text;
    expect(p).toContain(pausedAt(at, typed.length ? 'Hold it.' : ''));
    expect(p).toContain('\nStart now: none\nReady, and held by the lines above: PR-01, PR-07\n');
    expect(p).not.toContain('--- offer ---');
    expect(p).toContain('\nRecommended: nothing while it is paused\n');
    expect(p.trimEnd().split('\n').at(-1)).toBe('Its list is the one this chat showed last, so print no list: one line, that it is paused and what starts it again.');
    // The Board asks for one thing, once.
    expect(board(p, 'Needs you')).toBe(ASKS_AGAIN);
    expect(board(p, 'Next')).toMatch(/^PR-01 \(ready, and paused\)/);
    // The next update says so, and has nothing else to say but how far this session was read.
    expect(closing(p)).toContain(`Paused: ${at}`);
    expect(p).toMatch(/\(one is due now, whatever else this run did: Paused(?:, Read to)? changed\):\n/);
  });

  // Meant for the other project, it paused this one a run later, when nothing told it so any more.
  it('meant for the other project in this chat, is kept so by an update, and one is due at once', () => {
    const record = [...WITH_GO, saidLine(7, '2026-12-24T17:20:00Z', theirs), typedLine(8, LATER, 'pause'), saidLine(9, '2026-12-24T17:40:00Z', 'Weight is paused.')];
    const both = { others: [other('Weight')] };
    const settled = plan(facts({ ...both, heard: { [id(8)]: 'nothing' }, updates: [POSTED] }), record).text;
    expect(settled).toContain('\nClosing lines for an update (one is due now, whatever else this run did: Read to changed):\n');
    const kept = update('2026-12-24T17:45:00Z', Object.fromEntries(closing(settled).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)])));
    const later = plan(facts({ ...both, updates: [kept, POSTED] }), record).text;
    expect(later).toContain('\nClosing lines for an update (none is due for these alone):\n');
    for (const p of [settled, later]) expect(p).not.toContain('Paused: 2026');
  });

  // Nobody has answered it, so it is still the one thing asked.
  it('with no go yet the list goes out again, though this chat showed it last', () => {
    const p = plan(facts({ updates: [pausePost(LATER)] }), [HELLO, said]).text;
    expect(p).toContain(`\nOne go: none${pausedAt(LATER, '')}`);
    expect(offerIn(p)).toBe(OFFER);
  });

  // A wake every hour would print the same six rows each time, and the PM reads past them.
  const TOLD = saidEvent(2, OFFERED, SAID);
  const ELSEWHERE: Facts = { updates: [update('2026-12-24T17:00:00Z', { ...AFTER_GO, Successor: SELF, Dispatcher: OLD, Go: GO.replace(SELF, OLD), 'Read to': 'none' })], sessions: { [OLD]: 'review_ready' } };
  const THEIR_GO = [HELLO, ...readLines(OLD, TOLD, phoneEvent(3, TYPED, 'Go project'))];
  const five = offerIn(plan(facts({ prs: [merged('07')] }), [HELLO]).text);
  it.each<[string, Facts, string[], string[]]>([
    ['its rows are not the ones on it any more', { prs: [merged('07')] }, WITH_GO, ['01', '02', '03', '04', '05']],
    ['the PM asked for the project since', {}, [...WITH_GO, typedLine(9, '2026-12-24T17:40:00Z', '<command-name>/dispatch</command-name>\n<command-args>Fixture go</command-args>')], ['01', '02', '03', '04', '05', '07']],
    ['this chat showed another one after it', {}, [...WITH_GO, saidLine(9, '2026-12-24T17:40:00Z', five)], ['01', '02', '03', '04', '05', '07']],
    ['another chat showed it', ELSEWHERE, THEIR_GO, ['01', '02', '03', '04', '05', '07']],
    // A go typed under it here would answer nothing: only what a session said is a list.
    ['the PM pasted it here', { ...ELSEWHERE, heard: { [id(9)]: 'nothing' } }, [...THEIR_GO, typedLine(9, '2026-12-24T17:40:00Z', OFFER)], ['01', '02', '03', '04', '05', '07']],
  ])('brings the list back where %s', (_, over, record, rows) => {
    const p = plan(facts({ ...over, updates: [pausePost(LATER), ...((over.updates as object[]) ?? [])] }), record).text;
    expect(p).toContain(pausedAt(LATER, ''));
    expect(p).toContain('\nRecommended: the offer at the end, and nothing beside it\n');
    expect(rowsOffered(offerIn(p))).toEqual(rows);
  });

  it('is printed and posted with the go\'s two messages still to be read', () => {
    const p = plan(facts({ updates: [pausePost(LATER)] }), UNPROVEN).text;
    expect(p).toContain(pausedAt(LATER, ''));
    expect(closing(p)).toEqual(expect.arrayContaining([`Dispatcher: ${SELF}`, `Paused: ${LATER}`]));
  });

  it('on a machine with no record of the session, nor its id, is lifted a row at a time by what was picked after it, and no go is asked for', () => {
    // A first run has one place, and the row that is paused leaves it to the one that can start.
    const picked = { '01': '2026-12-24T17:29:00Z', '07': '2026-12-24T17:31:00Z' };
    const p = plan(facts({ updates: [pausePost(LATER)], picked }), null, { session: null }).text;
    expect(p).toContain(`${pausedAt(LATER, '')}"go" and its number starts one row\n`);
    expect(p).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p).toContain('\nReady, and waiting for a free slot: PR-01 (picked)\n');
    expect(board(p, 'Needs you')).toBe(ASKS_ONE);
    expect(p).not.toContain('"go project"');
    expect(closing(p)).toEqual(expect.arrayContaining(['Dispatcher: <this session>', `Paused: ${LATER}`, 'Read to: none']));
  });

  it('is lifted by a newer go, wherever it was typed and however its time was written', () => {
    const before = '2026-12-24T16:02:00Z';
    const updates = [pausePost(before, '2026-12-24 16:02 UTC'), update('2026-12-24T16:01:00Z', { Paused: '2026-12-24T16:00:30Z' })];
    const p = plan(facts({ updates }), [HELLO, said, typedLine(4, before, 'pause'), typedLine(3, TYPED, 'Go project'), ...reads()]).text;
    expect(p).toContain(STARTS_BOTH);
    expect(closing(p)).toContain('Paused: none');
  });

  it('lets one row through when the PM names it afterwards, holds the rest, and is on the Board in its other shape too', () => {
    const p = plan(facts(), [...WITH_GO, typedLine(8, LATER, 'pause'), typedLine(9, '2026-12-24T17:45:00Z', 'go 07')], {}, '--board', 'table').text;
    expect(p).toContain(pausedAt(LATER));
    expect(p).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p).toContain('\nReady, and held by the lines above: PR-01\n');
    expect(p).toContain('\nBoard (table; parses):\n');
    expect(board(p, 'Waiting on you')).toBe(ASKS_AGAIN);
    expect(board(p, 'Ready')).toMatch(/^PR-07 \(starts by itself\); PR-01 \(ready, and paused\)/);
  });

  it('in a project with no go holds the row queued behind it, and the offer leaves out what was taken out', () => {
    const left = { 'Left out': 'PR-07 (2026-12-24T16:20:00Z)', Queued: queued('01', '2026-12-24T16:21:00Z') };
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', left)], prs: [merged('06')], pmQueue: FULL_QUEUE }), [HELLO, typedLine(8, LATER, 'pause')]).text;
    expect(p).toContain(`\nOne go: none${pausedAt(LATER)}`);
    expect(p).toContain(HELD_01);
    expect(board(p, 'Needs you')).toBe(ASKS_AGAIN);
    expect(closing(p)).toEqual(lines({ ...left, Paused: LATER, 'Read to': `${SELF} · ${id(8)} · ${LATER}` }));
    expect(rowsOffered(offerIn(p))).toEqual(['01', '02', '03', '04', '05']);
    // With a row merged it is no new project, so nothing is said of a full queue.
    expect(offerIn(p)).not.toContain('Your queue');
  });
});

describe('a row the PM picked', () => {
  it('starts first when places are short, the newest word before one that has waited, which says what it waits for', () => {
    const p = plan(facts({ cap: 1, updates: [update('2026-12-24T15:30:00Z', { Queued: 'PR-01 (2026-12-24T15:00:00Z)' })] }), [...WITH_GO, typedLine(8, LATER, 'go 07')]).text;
    expect(p).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p).toContain('\nReady, and waiting for a free slot: PR-01 (picked)\n');
    expect(p).not.toContain('(picked) waits'); // said once
    expect(p).toContain('\nReady but over the cap, each needing a pick: PR-06\n'); // no go covers it
  });

  it('starts once: its launch uses the word up, an issue with no row included, and one off the finish line runs out, out loud', () => {
    const adhoc = started('CUL-9088', 's9', { issue: 'CUL-9088', branch: 'claude/fixture-go-adhoc-12241606' });
    const older = started('CUL-9088', 's8', { ...adhoc, session: 's8', branch: 'claude/fixture-go-adhoc-12241530', at: '2026-12-24T15:30:00Z' });
    const before = started('01', 's0', { at: '2026-12-24T15:30:00Z', branch: 'claude/fixture-go-pr01-12241530' }); // from before the word
    const f = facts({ launches: [started('01', 's1'), before, older, adhoc], sessions: { s0: 'gone', s1: 'gone', s8: 'gone', s9: 'working' } });
    const p = plan(f, [HELLO, typedLine(7, EARLY, 'go 01, 06, 07, CUL-9088')]).text;
    expect(p).toContain('\nStart now, no word needed: PR-07 (picked)\n');
    expect(p).toContain(`\n Note: PR-06 is off the Done means path, so your "go 06" (${EARLY}) ran out after two hours without a start. Only a new one starts it\n`);
    expect(closing(p)).toContain(`Queued: ${queued('07', EARLY)}`);
  });

  it('that does the work of two is one row by either number, on the finish line when the page names one of them', () => {
    const project = page(['| 07 |', '| 07 + 08 |'], ['(rows): 01, 02, 03, 04, 05, 07', '(rows): 01, 02, 03, 04, 05, 08']);
    expect(plan(facts({ project }), [HELLO, typedLine(7, EARLY, 'go 08')]).text).toContain('\nStart now, no word needed: PR-07 + 08 (picked)\n');
  });

  // No go starts one off the finish line, so the row behind it would wait for a word nobody asks for.
  it('and one off the finish line that a row on it waits for is asked for, until it is picked or at work', () => {
    const needs = (f: Facts, ...typed: string[]) => plan(facts(f), [...WITH_GO, ...typed]).lines.filter((l) => l.startsWith('Off the path, and'));
    const one = page(['| 06 |', '| 06 + 08 |'], ['| The third printer | PR-02 |', '| The third printer | PR-06 |']);
    expect(needs({ project: one })).toEqual(['Off the path, and PR-05 waits for it: PR-06 + 08 ("go 06" starts it)']);
    const two = page(['| The second printer | PR-01 |', '| The second printer | PR-06 |'], ['| The third printer | PR-02 |', '| The third printer | PR-06 |'], ['| An off-path tidy | — |', '| An off-path tidy | PR-07 |']);
    expect(needs({ project: two })).toEqual(['Off the path, and PR-02, PR-05 wait for it: PR-06 (not ready: after PR-07, not merged)']);
    expect(needs({ project: two }, typedLine(8, LATER, 'go 06'))).toEqual([]);
    // Closed, that word would start nothing.
    expect(needs({ project: one, issues: { ...issues, 'CUL-9006': issue(6, { state: 'Done' }) } })).toEqual(["Off the path, and PR-05 waits for it: PR-06 + 08 (CUL-9006 is Done with nothing merged, which is dispatch's to put right)"]);
    expect(needs({ project: two, launches: [started('06', 's6')], sessions: { s6: 'working' } })).toEqual([]);
  });

  it('is named with what it waits for, or why nothing starts for it, whatever its state', () => {
    const f = facts({ prs: [merged('01'), pull('07')], launches: ['01', '02', '07'].map((r) => started(r, `s${r}`)), sessions: { s01: 'completed', s02: 'working', s07: 'completed' }, needsAction: { s07: null } });
    const p = plan(f, [...WITH_GO, typedLine(8, LATER, 'go 01, 02, CUL-9005, 06, 07')]); // PR-05 by its issue
    expect(p.lines.filter((l) => l.includes('(picked)'))).toEqual([
      'Start now, no word needed: PR-06 (picked), PR-03, PR-04',
      ' PR-01 (picked) has merged as #901, so nothing starts for it',
      ' PR-02 (picked) is at work already (running since 2026-12-24T16:06:00Z), so the pick starts nothing more',
      expect.stringMatching(/^ PR-05 \(picked\) waits: after PR-02, not merged; /),
      ' PR-07 (picked) is at work already (an open PR: #907), so the pick starts nothing more',
    ]);
    // What merged leaves the queue, and so does what is at work: carried on, it would start again
    // once that ends. The rest wait in it.
    expect(closing(p.text)).toContain(`Queued: ${queued('05', LATER)}, ${queued('06', LATER)}`);
  });

  // It was started whatever its state said: closed, claimed by another chat, or in the night.
  it('that is an issue with no row says what stands in its way, as a row does', () => {
    const bare = (n: number, over: object = {}) => [`CUL-908${n}`, { id: `CUL-908${n}`, state: 'Todo', labels: [], blockedBy: [], ...over }];
    const f = facts({
      issues: { ...issues, ...Object.fromEntries([bare(1), bare(2, { state: 'Canceled' }), bare(3), bare(4, { labels: ['Live harm'] })]) },
      claims: [{ issue: 'CUL-9083', branch: 'claude/another-chat', at: LATER, released: false }, { issue: 'CUL-9081', branch: 'claude/one-that-let-go', at: LATER, released: true }],
    });
    const pick = typedLine(8, LATER, 'go CUL-9081, CUL-9082, CUL-9083, CUL-9084, CUL-9085');
    const said = (p: { lines: string[] }) => p.lines.filter((l) => l.startsWith(' CUL-')).map((l) => l.replace(' (picked)', ''));
    const START = 'has no row here: `plan --row`, then step 7b, once a slot is free';
    const settled = [' CUL-9082 is Canceled, so nothing starts for it', ` CUL-9083 is claimed on claude/another-chat since ${LATER}: read that session before anything starts`];
    const UNREAD = ' CUL-9085 has no row here, and its state was not read: add it to `issues`';
    expect(said(plan(f, [...WITH_GO, pick]))).toEqual([` CUL-9081 ${START}`, ...settled, ` CUL-9084 ${START}`, UNREAD]);
    // What stops the go holds one as it holds a row, a word from two hours back or a main that broke
    // since, and never a live harm.
    const HELD = ' CUL-9081 has no row here, and waits for the lines above';
    const frozen = { ...f, launches: [started('07', 's7')], sessions: { s7: 'blocked' }, needsAction: { s7: 'Approve or deny Bash' } };
    expect(said(plan(frozen, [...WITH_GO, pick]))[0]).toBe(` CUL-9081 ${START}`);
    expect(said(plan(frozen, [...WITH_GO, typedLine(8, OFFERED, 'go CUL-9081, CUL-9084')]))).toEqual([HELD, ` CUL-9084 ${START}`]);
    expect(said(plan({ ...f, mainRuns: [mainRun('failure', NOON, 'abcdef1234')] }, [...WITH_GO, pick]))).toEqual([HELD, ...settled, ` CUL-9084 ${START}`, UNREAD]);
    const night = '2026-12-25T07:00:00Z'; // 1 AM
    expect(said(plan({ ...f, now: night, mainRuns: [mainRun('success', LATER)] }, [...WITH_GO, pick]))[0]).toBe(' CUL-9081 has no row here, and waits for the morning');
  });
});

describe('what nobody read, short of holding every start', () => {
  it('a row\'s own issue half read holds that row, each by name, and the others go on', () => {
    const p = plan(facts({ prs: [merged('01')], issues: { ...issues, 'CUL-9002': issue(2, { labels: undefined }), 'CUL-9007': issue(7, { blockedBy: undefined }) } }), [...WITH_GO, typedLine(8, LATER, 'go 02')]).text;
    const why = (n: number) => ` PR-0${n} — CUL-900${n}'s labels and what blocks it were not read (its \`labels\` and \`blockedBy\`, an empty list for none)`;
    expect(p).toContain('\nStart now, no word needed: PR-03, PR-04\n');
    expect(p).toContain(`\nYours to put right, with no word from the PM (then run plan again):\n${why(2)}\n${why(7)}\n`);
    expect(p).not.toContain('(picked) waits'); // said once
  });

  it('what holds nothing is still named as not read, never as nothing there, and the lesson and the check-in stay as posted', () => {
    const kept = { Teach: 'PR-01', 'Check-in': '2026-12-24T19:00:00Z' };
    const p = plan(facts({ branches: undefined, triggers: undefined, notes: undefined, checkRuns: undefined, needsAction: undefined, appliedMigrations: undefined, updates: [update('2026-12-24T16:30:00Z', { ...AFTER_GO, ...kept })] }), WITH_GO);
    expect(p.text).toContain(STARTS_BOTH);
    expect(absent(p, [
      ' Not given, and it holds nothing: `branches`, `triggers`, `notes`, `checkRuns`',
      'PM queue: not read (no pmQueue in the facts)',
      '       (no applied-migrations list given: every PR migration reads as unapplied, so an idle one parks)',
      'Found since last run: the sort did not run (no findings in the facts file)',
      'Idle children: not read (no `checkRuns` in the facts)',
      'Permission prompts (Needs you): not read; add needsAction from get_session for every launched child',
      'Memory against GitHub: not compared (no `branches` in the facts)',
    ])).toEqual([]);
    expect(looks(p.text)).toEqual(arm('2026-12-24T19:30:00Z', 'Dec 24 13:30', `${NOW_STARTED} (\`triggers\` was not given: only if none is armed)`));
    expect(closing(p.text)).toEqual(lines({ ...AFTER_GO, ...kept }));
  });

  it('an After that names an issue nobody read holds its row, is dispatch\'s to read, and keeps back no offer', () => {
    const p = plan(facts({ project: page(['| The second printer | PR-01 |', '| The second printer | CUL-9800 merged |']) }), [HELLO]).text;
    expect(p).toContain('\nYours to put right, with no word from the PM (then run plan again):\n PR-02 — its After waits for CUL-9800, whose state was not read: add it to `issues`\n');
    expect(rowsOffered(offerIn(p))).toEqual(['01', '02', '03', '04', '05', '07']);
  });

  it('a row whose number nobody can read is among the held, by its own words, and no list goes out before it has one', () => {
    const project = page(['| 07 | CUL-9007 |', '| 8th | CUL-9008 | An older printer | — | B |\n| 07 | CUL-9007 |']);
    const p = plan(facts({ project }), [HELLO]);
    expect(p.text).toContain('\nYours to put right, with no word from the PM (then run plan again):\n the page\'s row "8th" (CUL-9008): PR cell unreadable: "8th". Give it a number of its own, with nothing else in the cell\n');
    expect(p.text).toContain('\n "8th" (CUL-9008) — PR cell unreadable: "8th"\n');
    expect(p.lines.at(-1)).toBe(NOT_YET);
  });
});

// A merge here wakes dispatch, and nothing that ends elsewhere does: the project would stand still.
describe('the next look, one line before the closing ones', () => {
  const routine = (kind: string, nextRunAt: string, session = SELF) => ({ prompt: `/dispatch wake · ${ALIAS} · ${kind}`, nextRunAt, session });
  const early = started('01', 'w1', { project: 'Early', issue: 'CUL-8001', branch: 'claude/early-pr01-12241606', at: LATER });
  const spoke = (session: string, at: string) => ({ session, kind: 'stopped', reason: 'your word on its plan', at });
  // PR-01 spoke last of this project's own.
  const AT_WORK: Facts = {
    others: [other('Early')], launches: [started('01', 's1'), started('07', 's7', { at: '2026-12-24T17:10:00Z' }), early],
    sessions: inState('working', ['s1', 's7', 'w1']), wakes: [spoke('s1', '2026-12-24T17:20:00Z'), spoke('w1', '2026-12-24T17:50:00Z')],
  };
  // The one place there is belongs to another project, and the one session started here has landed.
  const NO_SLOT: Facts = {
    cap: 1, others: [other('Early', ['`scripts/dispatch/fixtureA.ts`', '`scripts/dispatch/scale.ts`'])], prs: [merged('07')],
    launches: [started('07', 's7', { at: '2026-12-24T17:10:00Z' }), early], sessions: { s7: 'completed', w1: 'working' },
  };
  const RED_MAIN: Facts = { mainRuns: [mainRun('failure', LATER, 'abcdef1234')] };
  const LANDED = ['01', '02', '03', '04', '05'].map((r) => merged(r));
  const alone = (n: number, state: string) => ({ [`CUL-908${n}`]: { id: `CUL-908${n}`, state, labels: [], blockedBy: [] } });

  it.each<[string, Facts, string[], string[]]>([
    ['a session at work is given 90 minutes from its last word', AT_WORK, [], arm('2026-12-24T18:50:00Z', 'Dec 24 12:50', 'no session here has reported since')],
    ['one this session has booked near enough does for it', { ...AT_WORK, triggers: [routine('check-in', '2026-12-24T18:30:00Z', OLD), routine('check-in', '2026-12-24T19:20:00Z')] }, [], ['Next look: Dec 24 13:20 CT, booked already (no session here has reported since)']],
    ['rows that wait for what another project holds are looked at tomorrow, at this one\'s own minute', NO_SLOT, [], arm('2026-12-25T13:31:00Z', 'Dec 25 07:31', WAITS)],
    ['and by the morning update, where one is due', { ...NO_SLOT, triggers: [routine('progress', '2026-12-25T13:45:00Z')] }, [], [`Next look: Dec 25 07:45 CT, booked already (${WAITS})`]],
    ['that update starts nothing, so rows held for the night get a look of their own', { now: '2026-12-25T05:00:00Z', triggers: [routine('progress', '2026-12-25T13:45:00Z')] }, [], arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', 'rows wait for the morning')],
    ['with main broken, once it may be green again, for the row named since the pause', RED_MAIN, [typedLine(8, '2026-12-24T17:20:00Z', 'pause'), typedLine(9, '2026-12-24T17:25:00Z', 'go 07')], arm('2026-12-24T19:00:00Z', 'Dec 24 13:00', 'main may be green again')],
    ['not where a frozen session stops it too: main alone starts nothing', { ...RED_MAIN, launches: [started('07', 's7')], sessions: { s7: 'blocked' }, needsAction: { s7: 'Approve or deny Bash' } }, [], arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS)],
    ['nor in a project the PM paused, a row picked before that included', RED_MAIN, [typedLine(8, '2026-12-24T17:20:00Z', 'go 07'), typedLine(9, LATER, 'pause')], []],
    ['a picked issue with no row waits as a row does', { prs: [...LANDED, merged('07')], issues: { ...issues, ...alone(1, 'Todo') } }, [typedLine(8, LATER, 'go CUL-9081')], arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS)],
    ['with nothing left but what the PM took out and what is closed there is none', { prs: LANDED, issues: { ...issues, ...alone(2, 'Done'), ...alone(3, 'Duplicate') } }, [typedLine(8, LATER, 'skip 07'), typedLine(9, LATER, 'go CUL-9082, CUL-9083')], []],
  ])('%s', (_, over, record, line) => {
    expect(looks(plan(facts(over), [...WITH_GO, ...record]).text)).toEqual(line);
  });
});

// It was at work on a Friday afternoon, crashed at five, and nobody looked before Monday.
describe('the last row of a go, at work', () => {
  const FRIDAY = '2026-12-25T21:37:00Z';
  const last: Facts = {
    now: FRIDAY, mainRuns: [mainRun('success', '2026-12-25T21:00:00Z')], prs: ['01', '02', '03', '04', '05'].map((r) => merged(r)),
    launches: [started('07', 's07', { at: '2026-12-25T19:00:00Z' })], sessions: { s07: 'working' },
  };
  const looksOf = (over: Facts = {}, record: string[] = []) => looks(plan(facts({ ...last, ...over }), [...WITH_GO, ...record]).text);

  it('gets a look each morning, and none once it is over, idle or paused', () => {
    expect(looksOf()).toEqual(arm('2026-12-26T13:30:00Z', 'Dec 26 07:30', WAITS));
    expect(looksOf({ prs: ['01', '02', '03', '04', '05', '07'].map((r) => merged(r)), sessions: { s07: 'completed' } })).toEqual([]);
    expect(looksOf({ sessions: { s07: 'review_ready', another: 'working' } })).toEqual([]);
    expect(looksOf({}, [typedLine(8, '2026-12-25T21:30:00Z', 'pause')])).toEqual([]);
  });

  it('and where it died, that look starts it again', () => {
    const p = plan(facts({ ...last, now: '2026-12-26T13:30:00Z', mainRuns: [mainRun('success', '2026-12-26T13:00:00Z')], sessions: { s07: 'failed' }, needsAction: { s07: null } }), WITH_GO).text;
    expect(p).toContain('\nStart now, no word needed: PR-07\n');
  });
});

// The PM pauses, and answers a newer list that leaves out what was at work when it was made.
it('a row that only an earlier go covers gets its look too, in the morning or while a stop holds it', () => {
  const run = { launches: ['01', '07'].map((r) => started(r, `s${r}`)), sessions: inState('working', ['s01', 's07']), updates: [update('2026-12-24T16:07:00Z', AFTER_GO)] };
  const paused = [...WITH_GO, typedLine(4, '2026-12-24T17:00:00Z', 'pause')];
  const offer = offerIn(plan(facts(run), paused).text);
  expect(rowsOffered(offer)).toEqual(['02', '03', '04', '05']);
  const [printed, answered] = ['2026-12-24T17:20:00Z', LATER];
  const record = [...paused, saidLine(5, printed, offer), typedLine(6, answered, 'go project'), ...readLines(SELF, saidEvent(5, printed, offer), webEvent(6, answered, 'go project'))];
  const crashed = { ...run, prs: ['01', '02', '03', '04', '05'].map((r) => merged(r)), sessions: { s01: 'completed', s07: 'failed' }, needsAction: { s01: null, s07: null } };
  const night = plan(facts({ ...crashed, now: '2026-12-25T05:00:00Z', mainRuns: [mainRun('success', '2026-12-25T04:00:00Z')] }), record).text;
  expect(night).toContain('\nReady, held for the night (10 PM to 7 AM): PR-07\n');
  expect(looks(night)).toEqual(arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', 'rows wait for the morning'));
  const meter = callLines('list_events', { session_id: SELF, kinds: ['rate_limit_event'] }, { data: [meterEvent('2026-12-24T17:50:00Z', 0.6, Date.parse('2026-12-28T18:00:00Z') / 1000)] });
  const stopped = plan(facts(crashed), [...record, ...meter]).text;
  expect(stopped).toContain('\nReady, and held by the lines above: PR-07\n');
  expect(looks(stopped)).toEqual(arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS));
});

describe('a project with no go', () => {
  it('the run for one issue prints no kickoff and no offer, so a plain "go" there is that issue\'s', () => {
    const p = plan(facts(), [HELLO], {}, '--row');
    expect(p.status).toBe(0);
    expect(absent(p, ['Recommended (on the path): PR-01', '* **Needs you:** a pick: PR-01'])).toEqual([]);
    expect(p.text).not.toMatch(/offer ---|Forecast:|go project/i);
  });

  it('with no link to the project it says why there is no offer, and still hears a pause', () => {
    const p = plan(facts({ project: { ...PROJECT, url: undefined } }), [HELLO, said, typedLine(8, LATER, 'pause')]);
    expect(p.lines.at(-1)).toBe('No offer: the facts carry no `project.url` (get_project returns it), so a go could not be tied to this project.');
    expect(p.text).toContain('\nRecommended (on the path): PR-01\n');
    expect(p.text).toContain(pausedAt(LATER));
    expect(p.text).not.toContain('"go project"'); // none could be proven
    expect(board(p.text, 'Needs you')).toBe(`${ASKS_ONE}; a pick: PR-01`);
    expect(closing(p.text)).toContain(`Paused: ${LATER}`);
  });

  it('words it cannot place hold back the offer, where nothing is queued for them to hold', () => {
    const p = plan(facts(), [HELLO, typedLine(8, LATER, 'can we wait with that one')]);
    expect(p.text).toContain(`\nNot settled, so no offer and no update goes out before it is:\n "can we wait with that one" (${LATER}): `);
    expect(board(p.text, 'Needs you')).toBe('nothing');
    expect(p.lines.at(-1)).toBe(NOT_YET);
  });

  it('a page with no finish line and no ship bar is told so, and asked for picks', () => {
    const p = plan(facts({ project: { ...PROJECT, description: PAGE.replace(/^(Done means|Ship bar).*$/gm, '') } }), [HELLO]);
    expect(absent(p, [
      'Recommended (on the path): none: the page has no Done means (rows): line (Unblock kind g)',
      'Ship bar: the page has no Ship bar: line, so hardening has no stated end (Unblock kind g)',
      '* **Needs you:** a pick: PR-01',
      'No offer: the page has no Done means (rows): line, so nothing says which rows the project is (Unblock kind g).',
    ])).toEqual([]);
  });

  it('with every row taken out it offers none, says what brings one back, and asks for none', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { 'Left out': 'PR-01, PR-02, PR-03, PR-04, PR-05, PR-07' })] }), [HELLO]);
    expect(p.lines.at(-1)).toBe('No offer: every row left on the Done means path needs its own word ("go 01", "go 02", "go 03", "go 04", "go 05", "go 07"): the PM took it out, or its merge was undone.');
    expect(board(p.text, 'Needs you')).toBe('nothing');
  });

  it('a finish line in words it cannot place is printed and told in the offer, never dropped or in its way, and a new project hears that the queue is full', () => {
    const project = page(['(rows): 01, 02, 03, 04, 05, 07', '(rows): 01, 02, the wording row, 07'], ['**Critical path:**', '**Never at the same time:** the printers take turns\n\n**Critical path:**']);
    const p = plan(facts({ pmQueue: FULL_QUEUE, project, others: [other('Weight')], launches: [started('01', 'w1', WEIGHTS)], sessions: { w1: 'working' } }), [HELLO]).text;
    expect(p).toContain('\nDone means: "the wording row" names no row this can read, so whatever it means is off the path (Unblock kind g)\n');
    const offer = offerIn(p);
    expect(rowsOffered(offer)).toEqual(['01', '02', '07']);
    expect(offer).toContain('\nDispatch first rewords 2 lines of the page about order, with the same meaning, so it can follow them. That needs nothing from you.\n');
    expect(offer).toContain('Your queue holds 32 questions, past its limit of 30');
  });

  it('three things that wait for the PM are named with what they hold, and any more are counted', () => {
    const after: Record<string, string> = { '02': 'The second printer | PR-01', '03': 'Vomit escalation wording | PR-01', '04': 'A migration for the fixture column | PR-01', '05': 'The third printer | PR-02' };
    const waits = (...rows: string[]) => plan(facts({ project: page(...rows.map((r): [string, string] => [after[r], `${after[r]}, question ${Number(r)} ruled`])) }), [HELLO]).lines.find((l) => l.startsWith('Holding rows on you:'));
    expect(waits('02', '03', '04')).toMatch(/^Holding rows on you: (?:your answer to question \d \(frees 0, holds \d\)(?:; |$)){3}$/);
    expect(waits('02', '03', '04', '05')).toMatch(/^Holding rows on you: (?:your answer to question \d \(frees 0, holds \d\)(?:; )?){3} and 1 more$/);
  });

  it('on a busy project everything that holds a row, and everything else the run found, is there to read', () => {
    const others = (number: number, migration: string) => pull('10', { number, headRef: `claude/other-${number}`, files: ['lib/sync.ts', migration] });
    const p = plan(facts({
      project: page(['| Vomit escalation wording | PR-01 |', '| Vomit escalation wording | PR-01, the wording ruled |'], ['| The third printer | PR-02 |', '| The third printer | PR-02, before GA |'], ['Builds `scripts/dispatch/fixtureF.ts`', 'Builds `lib/ink.ts`']),
      cap: 3, launches: [started('04', 's4')], sessions: { s4: 'blocked' }, needsAction: { s4: 'Approve or deny Bash' }, titles: { s4: 'The migration' }, pmQueue: FULL_QUEUE,
      prs: [others(910, 'supabase/migrations/151_a.sql'), others(911, 'supabase/migrations/151_b.sql')],
      productionLib: [], unblock: ['U1 · add the Done when line of PR-05'], index: 'CUL-9900', issues: ADDED,
    }), [HELLO], { cwd: checkout({ main: NOTHING, tree: NOTHING }) });
    expect(absent(p, [
      '       waiting on the PM 3 of 3 · writes production 3 of 3 · migrations 3 of 1',
      'Scope: 6 planned · 7 now (+1 added this week)',
      "PM queue: 32 actionable of 30 (0 parked until their track starts): over the cap (a new project's offer says so; it holds no row)",
      'Migrations: next free number 152; 151 held by #910 and #911 (the later renumbers)',
      'Files held twice: lib/sync.ts (#910, #911)',
      'Holding rows on you: your answer to the wording (frees 0, holds 1)',
      'Release and GA gates: before GA (holds PR-05)',
      'Ready but over the cap, each needing a pick: PR-01, PR-06',
      'Held:',
      ' PR-03 — after PR-01, not merged; a ruling: "the wording ruled"',
      ' PR-07 — writes production: 3 of 3', // the server runs the file it builds, whatever the facts say, so its merge is the PM's too
      ' PR-04 — a permission prompt: "Approve or deny Bash" in "The migration" (s4); open that session and answer it',
      '* **Unblock:** U1 · add the Done when line of PR-05',
      '* **For you:** your answer to the wording (frees 0) → CUL-9900',
      'Forecast: 5 rows · 3 typed inputs (go project, 1 to settle first, then PR-01 0 · PR-02 0 · PR-03 0 · PR-05 0 · PR-07 1)',
    ])).toEqual([]);
    // It has started, so its offer says nothing of the queue.
    expect(rowsOffered(offerIn(p.text))).toEqual(['01', '02', '03', '05', '07']);
    expect(offerIn(p.text)).not.toContain('Your queue');
  });
});

describe('a row taken back stays out until the PM names it', () => {
  const OUT_07 = 'PR-07 (2026-12-24T17:00:00Z)';
  const skip = typedLine(8, '2026-12-24T17:00:00Z', 'skip 07');

  it('across a hand over, by the update alone', () => {
    const taken = plan(facts(), [...WITH_GO, skip]).text;
    expect(taken).toContain(STARTS_01);
    expect(taken).toContain('\nLeft out: PR-07 ("go 07" starts one)\n');
    // An update posted with no closing lines brings nothing back, and a dispatcher's id left in
    // the facts from before names nobody: the machine knows which session it is.
    const f = facts({ dispatcher: SELF, sessions: { [SELF]: 'review_ready' }, updates: [bare('2026-12-24T17:02:00Z'), { body: handedTo(NEXT, updateOf(taken)), createdAt: '2026-12-24T17:01:00Z' }] });
    const next = plan(f, [HELLO, ...reads()], { session: NEXT }).text;
    expect(next).toContain(STARTS_01);
    expect(closing(next)).toEqual(lines({ Dispatcher: NEXT, Go: GO, 'Left out': OUT_07, 'Read to': `${NEXT} · none` }));
    // What was typed in the chat it came from is that chat's to post, if it is still there.
    const unasked = plan({ ...f, sessions: {} }, [HELLO, ...reads()], { session: NEXT }).text;
    expect(unasked).toContain(`:\n whether ${SELF}, which handed this over, is still there (get_session, into \`sessions\`; "gone" when there is none or it is archived)\n`);
    expect(unasked).toContain('\nStart now: none\n');
  });

  it('typed before the go\'s two messages were read, as a pause is: the session after has both from the update', () => {
    const f = facts({ updates: [update('2026-12-24T16:30:00Z', { ...AFTER_GO, Successor: NEXT })] });
    const waiting = plan(f, [HELLO, skip, typedLine(9, LATER, 'pause')], { session: NEXT }).text;
    expect(waiting).toContain('\nOne go: found, not checked yet.');
    expect(closing(waiting)).toEqual(lines({ Dispatcher: NEXT, Go: GO, Paused: LATER, 'Left out': OUT_07, 'Read to': `${NEXT} · ${id(9)} · ${LATER}` }));
    const after = plan(facts({ sessions: { [NEXT]: 'review_ready' }, updates: [{ body: handedTo(THIRD, updateOf(waiting)), createdAt: '2026-12-24T17:31:00Z' }] }), [HELLO, ...reads()], { session: THIRD }).text;
    expect(after).toContain(pausedAt(LATER, ''));
    expect(after).toContain('\nReady, and held by the lines above: PR-01\n');
  });

  it('across a pause: the offer that comes back leaves it out, and so does the go that answers it', () => {
    const first = [HELLO, said, typedLine(3, TYPED, 'Go project except 07'), ...reads(phoneEvent(3, TYPED, 'Go project except 07')), typedLine(4, '2026-12-24T16:20:00Z', 'pause')];
    const offer = offerIn(plan(facts(), first).text);
    expect(offer).toContain('\nPR-07 stays out, as you asked. "go 07" starts it.\n');
    expect(rowsOffered(offer)).toEqual(['01', '02', '03', '04', '05']);
    const [printed, answered] = ['2026-12-24T16:21:00Z', '2026-12-24T16:30:00Z'];
    const p = plan(facts(), [...first, saidLine(5, printed, offer), typedLine(6, answered, 'go project'), ...readLines(SELF, saidEvent(5, printed, offer), webEvent(6, answered, 'go project'))]).text;
    expect(p).toContain(`\nOne go: typed ${answered} in ${SELF}, covering 5 rows\n`);
    expect(p).toContain(STARTS_01);
    expect(closing(p)).toEqual(expect.arrayContaining(['Paused: none', `Left out: PR-07 (${TYPED})`]));
  });

  it('and where it had started it goes on, says so, and starts no second time', () => {
    const f = facts({
      launches: ['01', '04', '07'].map((r) => started(r, `s${r}`)), sessions: { s01: 'working', s04: 'completed', s07: 'completed' }, needsAction: { s04: null, s07: null },
      prs: [pull('04', { files: ['supabase/migrations/150_fixture_col.sql'] }), pull('07')],
    });
    const p = plan(f, [...WITH_GO, typedLine(8, LATER, 'skip 01, 04, 07')]).text;
    expect(p).toContain('\nLeft out after they had started, so they go on unless the PM stops them there, and start no second time: PR-01, PR-04, PR-07\n');
    expect(p).not.toContain('\nLeft out: ');
  });

  it('from the queue as well', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { Queued: 'PR-07 (2026-12-24T16:20:00Z)' })] }), [HELLO, skip]).text;
    expect(p).not.toContain('Start now, no word needed');
    expect(closing(p)).toEqual(lines({ 'Left out': OUT_07, 'Read to': `${SELF} · ${id(8)} · 2026-12-24T17:00:00Z` }));
  });

  it('and one queued under a title that is other work on the page now starts nothing, and is asked about', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { Queued: 'PR-07 (2026-12-24T16:20:00Z · The old plotter)' })] }), [HELLO]).text;
    expect(p).not.toContain('Start now, no word needed');
    expect(p).toContain('\n Note: an update queued PR-07 as "The old plotter", and the page\'s PR-07 is other work now, so it starts nothing. Ask the PM which row they meant\n');
    expect(closing(p)).toContain('Queued: none');
  });

  it('a message it cannot place holds everything, an update too, until the dispatcher says what it means', () => {
    const record = [...WITH_GO, typedLine(8, LATER, 'can we wait with the last one')];
    const p = plan(facts(), record).text;
    const [, open] = /\nNot settled, so nothing starts, and no offer and no update goes out before it is:\n (.*)\n/.exec(p)!;
    expect(open.startsWith(`"can we wait with the last one" (${LATER}): `)).toBe(true);
    expect(open).toContain(`\`heard\`: {"${id(8)}": "pause"}`); // where its meaning goes
    expect(p).toContain('\nReady, and held by the lines above: PR-01, PR-07\n');
    expect(board(p, 'Next')).toMatch(/^PR-01 \(ready, and held\); PR-07 \(ready, and held\); /);
    expect(checkUpdate(updateOf(p), facts(), record)).toMatchObject(refused(`not settled: ${open}`));
    const told = plan(facts({ heard: { [id(8)]: 'skip 07' } }), record).text;
    expect(told).toContain(`\nTaken from what the PM typed (say so to them):\n "can we wait with the last one" (${LATER}) as skip 07\n`);
    expect(told).toContain(STARTS_01);
    expect(closing(told)).toContain(`Left out: PR-07 (${LATER})`);
    // Asked again without `heard`, it holds everything again, so no update is due to keep it.
    const talk = plan(facts({ heard: { [id(8)]: 'nothing' }, updates: [update('2026-12-24T17:10:00Z', AFTER_GO)] }), record).text;
    expect(talk).toContain('\nClosing lines for an update (none is due for these alone):\n');
  });
});

// A session that handed over is still open, is still woken, and still holds the go.
describe('another session runs the project now', () => {
  const carried = { Teach: 'PR-03', 'Check-in': '2026-12-24T18:31:00Z', Go: GO, 'Left out': 'PR-01 (2026-12-24T16:40:00Z), PR-07 (2026-12-24T16:40:00Z)', Queued: queued('02', '2026-12-24T16:41:00Z') };
  const theirs = update('2026-12-24T17:00:00Z', { Dispatcher: NEXT, ...carried });
  const updates = [theirs, update('2026-12-24T16:30:00Z', AFTER_GO)];
  const moved = (at = '2026-12-24T17:00:00Z') => `Moved: ${NEXT} runs this project now (its update of ${at}). Start nothing here and write no Board. Pass on what woke you. A go or a pause typed here counts: post the update printed below when one is due. An "apply" or a "merge" typed here does nothing: tell the PM at once to type it in ${NEXT}. "take over" typed here brings the project back.`;

  it('nothing starts here and no Board is written; what was typed here is passed on in the other session\'s name', () => {
    // A sweep is no word about this project.
    const p = plan(facts({ updates, teach: '05', sessions: { [NEXT]: 'working' } }), [...WITH_GO, typedLine(7, '2026-12-24T17:20:00Z', '/sweep'), typedLine(8, LATER, 'pause')]);
    expect(p.lines).toEqual([
      `/dispatch · ${ALIAS} · facts as of ${NOON} (dry run: nothing is written)`,
      moved(),
      `One go: typed ${TYPED} in ${SELF}, covering 6 rows`,
      '',
      'Closing lines for an update (one is due now, whatever else this run did: Paused changed):',
      ...lines({ ...carried, Dispatcher: NEXT, Paused: LATER, 'Read to': `${SELF} · ${id(8)} · ${LATER}` }).map((l) => `  ${l}`),
    ]);
  });

  it.each<[string, Facts, string[]]>([
    ['the PM types "take over" here', { sessions: { [NEXT]: 'working' } }, [typedLine(8, LATER, 'Take over')]],
    ['the other session failed', { sessions: { [NEXT]: 'failed' } }, []],
  ])('it comes back here, with every line it carried, when %s', (_, over, typed) => {
    const p = plan(facts({ updates, heard: { [NEXT]: 'nothing' }, ...over }), [...WITH_GO, ...typed]).text;
    expect(p).not.toContain('Moved:');
    expect(p).toContain('\nStart now: none\n'); // both ready rows are left out, by the other session's lines
    expect(p).toContain('\n PR-02 (picked) waits: after PR-01, not merged\n');
    // Its check-in is one of its own routines, so this session arms another.
    expect(closing(p)).toEqual(lines({ ...carried, 'Check-in': 'none', 'Read to': typed.length ? `${SELF} · ${id(8)} · ${LATER}` : AFTER_GO['Read to'] }));
  });

  it('what was typed over there after the last word its update had read is asked for before anything starts here', () => {
    const read = '2026-12-24T16:58:00Z';
    const last = update('2026-12-24T17:00:00Z', { Dispatcher: NEXT, ...carried, 'Read to': `${NEXT} · ${id(5)} · ${read}` });
    const p = plan(facts({ updates: [last], sessions: { [NEXT]: 'gone' } }), WITH_GO).text;
    expect(p).toMatch(new RegExp(`\nNot settled, so nothing starts, .*:\n what the PM typed in ${NEXT}, .*, after ${read}\\. .*\`heard\`: {"${NEXT}": "nothing"}`));
    expect(p).toContain('\nStart now: none\n');
  });

  it('it stays there while that session is only idle, past an update with no closing lines, and from a new chat beside it', () => {
    const p = plan(facts({ updates: [bare('2026-12-24T17:10:00Z'), theirs], sessions: { [NEXT]: 'completed' } }), [HELLO, ...reads()], { session: THIRD });
    expect(p.lines[1]).toBe(moved());
    expect(p.text).not.toMatch(/Start now|Arm one check-in|Next look/); // the look is the other session's to book
    expect(closing(p.text)).toEqual(expect.arrayContaining([`Dispatcher: ${NEXT}`, 'Teach: PR-03', 'Check-in: 2026-12-24T18:31:00Z', `Left out: ${carried['Left out']}`]));
  });

  it('it moves with the update that hands it over, whatever was typed before that and whatever the session says itself', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { ...AFTER_GO, 'Check-in': LATER, Successor: NEXT })] }), [...WITH_GO, typedLine(8, '2026-12-24T16:29:00Z', 'take over'), saidLine(9, LATER, 'Take over is what brings it back here.')]);
    expect(p.lines.slice(1, 3)).toEqual([moved('2026-12-24T16:30:00Z'), ` Not read: whether ${NEXT} still runs this project (get_session, into \`sessions\`; "gone" when there is none or it is archived)`]);
    expect(closing(p.text)).toContain('Check-in: none'); // the one it carried has passed
  });

  it('a typed /sweep takes over the loose ends', () => {
    const project = { ...page(['Alias: Fixture go\n', '']), name: 'Loose ends' };
    const p = plan(facts({ project, updates: [update('2026-12-24T17:00:00Z', { Dispatcher: NEXT })], sessions: { [NEXT]: 'working' }, heard: { [NEXT]: 'nothing' } }), [HELLO, typedLine(8, LATER, '/sweep')]).text;
    expect(closing(p)).toContain(`Dispatcher: ${SELF}`);
  });
});

describe('what GitHub and the updates say, over the list the dispatcher wrote', () => {
  // Linear stores an issue's id as a link or a tag, and a session bolds what it likes.
  const link = (n: number) => `[CUL-${n}](https://linear.app/projectnyx/issue/CUL-${n})`;
  const tag = (n: number) => `<issue id="0a1b2c3d-0000-4000-8000-00000000${n}" href="https://linear.app/projectnyx/issue/CUL-${n}">CUL-${n}</issue>`;

  it('a launch holds its row however it was written down, and when the list leaves it out', () => {
    const older = update('2026-12-24T16:07:00Z', AFTER_GO,
      launchLine('01', 'session_01').replace('CUL-9001', link(9001)).replace('PR-01', '**PR-01**'),
      launchLine('02', 'session_02').replace('CUL-9002', tag(9002)),
      launchLine('03', 'session_03'));
    const p = plan(facts({
      updates: [update('2026-12-24T16:40:00Z', AFTER_GO), older],
      launches: [
        started('03', undefined), // its session is in the update
        started('4', 'session_04', { project: PROJECT.name, branch: undefined, issue: 'CUL-8004' }), // the full name, and nothing but its number to find it by
        started('6', 'session_06', { project: 'the fixture', branch: undefined, issue: 'CUL-9006' }), // a name of the dispatcher's own
      ],
      sessions: inState('working', ['01', '02', '03', '04', '06', '07'].map((r) => `session_${r}`)),
    }), [...WITH_GO, ...made('session_07', '2026-12-24T16:06:00Z', '07')]).text; // made here, and listed nowhere yet
    for (const row of ['01', '02', '03', '04', '06', '07']) expect(p).toContain(`\n PR-${row} — running since 2026-12-24T16:06:00Z`);
    expect(p).toMatch(/\nSlots: 6 − .* = 0\n/);
    expect(p).not.toContain('Two sessions on one row');
  });

  // A day on, a claim holds nothing by itself: what holds PR-01 is that it was started.
  it('a claim that names its session is a launch, and one whose pull request is open asks for none', () => {
    const claim = (row: string, session?: string) => ({ issue: `CUL-90${row}`, branch: headRef(row), session, at: '2026-12-24T16:06:00Z', released: false });
    const p = plan(facts({ now: '2026-12-25T18:00:00Z', mainRuns: [mainRun('success', '2026-12-25T17:00:00Z')], claims: [claim('01', 's1'), claim('07')], prs: [pull('07')], sessions: { s1: 'completed' }, needsAction: { s1: null } }), WITH_GO).text;
    expect(p).toContain('\nStart now: none\n');
    expect(p).toContain('\n PR-01 — started before, and s1 ended with no PR and no word\n');
    expect(p).not.toContain(' Not read');
  });

  it('a branch with nothing beside it holds its row, since somebody may have started it', () => {
    const p = plan(facts({ branches: [headRef('01'), headRef('07')] }), WITH_GO).text;
    const lone = (row: string) => ` PR-${row} — ${headRef(row)} is on the remote with no launch, claim or PR beside it, so somebody may have started it (find its session, and add it to \`launches\`)\n`;
    expect(p).toContain('\nStart now: none\n');
    expect(p).toContain(`\nYours to put right, with no word from the PM (then run plan again):\n${lone('01')}${lone('07')}`);
  });

  it('a pull request its session left to the PM is asked for, a database change by the word that applies it, and one still at work is not', () => {
    const stopped = (row: string, reason: string) => ({ session: `s${row}`, kind: 'stopped', reason, at: LATER });
    const f = facts({
      prs: [merged('01'), pull('02'), pull('04', { files: ['supabase/migrations/150_fixture_col.sql'] }), pull('07')], launches: ['02', '04', '07'].map((r) => started(r, `s${r}`)),
      sessions: { s02: 'working', s04: 'blocked', s07: 'completed' }, needsAction: { s04: 'Reply with apply 150', s07: null }, titles: { s04: 'The fixture column' },
      wakes: [stopped('04', 'waiting on PM: apply 150'), stopped('07', 'which of two names')],
    });
    const ask = 'PR-04 (#904): type "apply 150" in the dispatcher\'s chat; PR-07 waits for you (#907: which of two names)';
    const p = plan(f, WITH_GO).text;
    expect(p).toContain('\n PR-04 — waits for "apply 150", typed here and not in its own session: "Reply with apply 150" in "The fixture column" (s04)\n');
    expect(board(p, 'Needs you')).toBe(ask);
    expect(board(p, 'Running')).toBe('PR-02 (#902, in review)');
    expect(progress(f, WITH_GO)).toContain(`\nOn you: ${ask}\n`);
  });

  it('a line about a row nobody started holds nothing, and a launch whose session was left out still holds its own', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:07:00Z', AFTER_GO, '* PR-01 · CUL-9001 · waits for a slot', launchLine('07', 'nobody').replace(' · session nobody', ''))] }), WITH_GO).text;
    expect(p).toContain(STARTS_01);
    expect(p).toMatch(/\n PR-07 — started before/);
  });

  it('an issue with no row leaves the queue once it was started, though the update that says so still queues it', () => {
    const line = (n: number, issue: string) => `* adhoc · ${issue} · session session_${n} · branch claude/fixture-go-adhoc-1224${n} · 2026-12-24T16:06:00Z · picked`;
    const posted = update('2026-12-24T16:07:00Z', { Queued: `CUL-9088 (${TYPED}), CUL-9089 (${TYPED})` }, line(9088, link(9088)), line(9089, tag(9089)));
    expect(closing(plan(facts({ updates: [posted], sessions: inState('working', ['session_9088', 'session_9089']) }), [HELLO]).text)).toEqual(lines());
  });

  it('two sessions on one row are both named, to the dispatcher and on the Board', () => {
    const again = started('07', 'session_08', { at: '2026-12-24T17:10:00Z', branch: 'claude/fixture-go-pr07-12241710' });
    const p = plan(facts({ launches: [started('07', 'session_07'), again], sessions: inState('working', ['session_07', 'session_08']) }), WITH_GO).text;
    expect(p).toContain('\nTwo sessions on one row (Needs you: which one goes on; close the other):\n PR-07 — session_08 and session_07\n');
    expect(board(p, 'Needs you')).toBe('PR-07 (two sessions build it, close one: session_08, session_07)');
  });

  it('another project\'s migration takes the one place there is for one, and a pause typed here for that project is its own', () => {
    const weight = other('Weight', ['The first printer', 'A migration for the scale'], ['Builds `scripts/dispatch/fixtureA.ts`', 'Migration `supabase/migrations/151_scale.sql`']);
    const p = plan(facts({ others: [weight], launches: [started('01', 'w1', { ...WEIGHTS, project: weight.name })], sessions: { w1: 'working' }, prs: [merged('01'), merged('07')] }), [...WITH_GO, typedLine(8, LATER, '/dispatch pause Weight')]).text;
    expect(p).toContain('\nSlots: 6 − Weight PR-01 (running) = 5\n');
    expect(p).toContain('\nStart now, no word needed: PR-02, PR-03\n');
    expect(p).toContain('\n PR-04 — migrations: 1 of 1\n');
  });

  it('what the updates remember is held against the branches and merges there are', () => {
    const long = 'claude/fixture-go-a-project-for-the-preflight-pr02-12241700'; // named in full, as before projects had an alias
    const earlier = { number: 880, headRef: 'claude/fixture-go-pr03-12110900', createdAt: '2026-12-11T09:00:00Z', mergedAt: '2026-12-11T10:00:00Z' }; // from before the oldest update read
    const f = facts({
      branches: [headRef('01'), headRef('07'), long], prs: [merged('01'), merged('03', earlier)], sessions: { session_01: 'completed' },
      updates: [update('2026-12-24T17:10:00Z', { ...AFTER_GO, Queued: 'PR-01 (2026-12-24T16:30:00Z)' }, launchLine('01', 'session_01'))], updatesSince: '2026-12-12T00:00:00Z',
    });
    const p = plan(f, WITH_GO).text;
    expect(part(p, 'Memory against GitHub', '\n\nArm one check-in')).toBe(`Memory against GitHub: \n - ${headRef('07')} has no launch line: a launch never recorded\n - ${long} has no launch line: a launch never recorded\n - Queued: still names PR-01, merged as #901\n - not read, so nobody knows who approved #901: each one's \`body\`, and its head in \`headShas\``);
    // Read whole, they reach back to the oldest one; with nothing said of how far, two weeks.
    const OLDER = `\n - ${earlier.headRef} (#880, merged) has no launch line: a launch never recorded\n`;
    expect(plan({ ...f, updates: [...(f.updates as object[]), bare('2026-12-11T08:00:00Z')], updatesSince: 'all' }, WITH_GO).text).toContain(OLDER);
    expect(plan({ ...f, updatesSince: undefined }, WITH_GO).text).toContain(OLDER);
  });
});

// CUL-1623, and the wait R1 left: only the simulator's run builds native code.
describe('launched rows whose checks are over', () => {
  const check = (name: string, conclusion: string | null) => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, completed_at: conclusion && '2026-12-24T17:20:00Z' });
  const green = REQUIRED_CHECKS.map((n) => check(n, 'success'));
  const idle = (row: string, file = `scripts/dispatch/built${row}.ts`) => pull(row, { mergeable: true, lastCommitAt: '2026-12-24T16:40:00Z', files: [file] });
  const rows = ['01', '02', '03', '04', '06', '07'];
  const f = facts({
    prs: [idle('01'), idle('02'), idle('03'), idle('04', 'supabase/migrations/150_fixture_col.sql'), idle('06'), idle('07', 'widgets/fixtureF.ts')],
    launches: rows.map((r) => started(r, `s${r}`)), sessions: inState('completed', rows.map((r) => `s${r}`)),
    checkRuns: { 901: green, 902: green, 903: green, 904: green, 906: [...green.slice(1), check(REQUIRED_CHECKS[0], null)], 907: [...green, check(SIM_CHECK, 'cancelled')] },
    headShas: { 901: 'aaa', 902: 'bbb', 903: 'ccc', 904: 'ddd', 906: 'fff', 907: 'eee' },
    notes: [{ session: 's01', sha: 'aaa', at: '2026-12-24T17:40:00Z' }],
    wakes: [{ session: 's02', kind: 'stopped', reason: 'your word on its merge', at: '2026-12-24T17:10:00Z' }],
    findings: [9201, 9202, 9203, 9204].map((n) => finding(n, 'LOUD', { relatedTo: ['CUL-9003'], createdAt: '2026-12-24T17:00:00Z', surface: 'home' })), ...SORTED,
  });

  // PR-02 told dispatch it waits for the PM, and PR-04 waits for its migration: neither is idle.
  it('one that nothing holds goes back to its own session, once for each commit, and no native change is ever called green', () => {
    const p = plan(f, WITH_GO).text;
    expect(p).toContain('\n       parked (no slot, files reserved): PR-04 (#904, parked)\n');
    expect(p).toContain('\nFindings per row (cap 3, safety uncapped): PR-03 4');
    expect(part(p, 'Idle children', '\n\nPermission')).toBe([
      'Idle children: ',
      ' PR-01 #901 — stalled; this head was noted at 2026-12-24T17:40:00Z, so nothing is sent again',
      ' PR-03 #903 — stalled; the note is held: over the findings cap: fold its findings into one class issue first',
      ' PR-06 #906 — idle while its checks run',
      ' PR-07 #907 — stalled: send_message to s07:',
      '    /dispatch note · PR-07 · #907 at eee: the simulator run its native change waits for ended without a pass at 2026-12-24T17:20:00Z, the other checks that count passed, and this session is idle.',
    ].join('\n'));
    expect(looks(p)).toEqual(arm('2026-12-24T18:20:00Z', 'Dec 24 12:20', 'a session waits for its checks'));
  });

  // Left out, it would read as a session that waits for nothing.
  it('one that cannot be judged yet, or whose checks will not end, is named with why', () => {
    const late = (name: string) => ({ ...check(name, 'success'), completed_at: '2026-12-24T17:56:00Z' });
    const p = plan({ ...f, prs: [
      { ...idle('01'), mergeable: null }, idle('02'), { ...idle('03'), mergeable: undefined }, idle('04', 'supabase/migrations/150_fixture_col.sql'),
      { ...idle('06'), lastCommitAt: '2026-12-24T15:50:00Z' }, idle('07'),
    ], checkRuns: { ...(f.checkRuns as object), 907: REQUIRED_CHECKS.map(late) } }, WITH_GO).text;
    expect(part(p, 'Idle children', '\n\nPermission')).toBe([
      'Idle children: ',
      ' PR-01 #901 — idle: GitHub has not said yet whether it can merge. It gets its note at 2026-12-24T18:10:00Z, unless its own wake comes first',
      ' PR-03 #903 — idle, and whether it can merge was not read (`mergeable`): add it to the facts and run plan again',
      ' PR-06 #906 — idle: its checks have not finished in 2 hours. Read them on GitHub: nothing here waits for them any more',
      ' PR-07 #907 — idle: its checks are over. It gets its note at 2026-12-24T18:06:00Z, unless its own wake comes first',
    ].join('\n'));
    expect(looks(p)).toEqual(arm('2026-12-24T18:06:00Z', 'Dec 24 12:06', 'a session may sit idle on checks that have ended'));
  });

  it('one that gets its note now is looked at once more, 20 minutes on', () => {
    const p = plan({ ...f, prs: [idle('07')], launches: [started('07', 's07')], checkRuns: { 907: green }, findings: undefined }, WITH_GO).text;
    expect(p).toContain('\n PR-07 #907 — stalled: send_message to s07:\n');
    expect(looks(p)).toEqual(arm('2026-12-24T18:20:00Z', 'Dec 24 12:20', 'a session may sit idle on checks that have ended'));
  });

  // The update of the next morning puts it on the PM once the note has had its twenty minutes.
  it('one that got its note a while ago is looked at when its twenty minutes are over, and never again', () => {
    const at = (when: string) => plan({ ...f, prs: [idle('01')], launches: [started('01', 's01')], checkRuns: { 901: green }, findings: undefined, notes: [{ session: 's01', sha: 'aaa', at: when }] }, WITH_GO).text;
    expect(at('2026-12-24T17:45:00Z')).toContain('\n PR-01 #901 — stalled; this head was noted at 2026-12-24T17:45:00Z, so nothing is sent again');
    expect(looks(at('2026-12-24T17:45:00Z'))).toEqual(arm('2026-12-24T18:05:00Z', 'Dec 24 12:05', 'a session may sit idle on checks that have ended'));
    expect(looks(at('2026-12-24T17:40:00Z'))).toEqual(arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS));
  });

  // Its merge is the PM's once its checks are over, so somebody looks then, and no note goes out.
  it('one parked on the PM is looked at while its checks run, and put to them when they are over', () => {
    const parked = (over: object, checks = green) => plan({ ...f, prs: [{ ...idle('04', 'supabase/migrations/150_fixture_col.sql'), ...over }], launches: [started('04', 's04')], checkRuns: { 904: checks }, findings: undefined }, WITH_GO).text;
    const running = parked({}, [...green.slice(1), check(REQUIRED_CHECKS[0], null)]);
    expect(running).toContain('\n PR-04 #904 — idle while its checks run\n');
    expect(looks(running)).toEqual(arm('2026-12-24T18:20:00Z', 'Dec 24 12:20', 'a session waits for its checks'));
    const over = parked({}, green.map((c) => ({ ...c, completed_at: '2026-12-24T17:55:00Z' })));
    expect(over).toContain('\n PR-04 #904 — idle: its checks are over. It is put to the PM at 2026-12-24T18:05:00Z, unless its own wake comes first\n');
    expect(looks(over)).toEqual(arm('2026-12-24T18:05:00Z', 'Dec 24 12:05', 'a session may sit idle on checks that have ended'));
    expect(parked({})).toContain('\nIdle children: none\n');
  });

  // Without them each look would print the same note, and book the next look, all day.
  it('with the notes it sent left out, it says that it cannot know whether one went out, and books no look for it', () => {
    expect(looks(plan({ ...f, prs: [idle('07')], launches: [started('07', 's07')], checkRuns: { 907: green }, findings: undefined, notes: undefined }, WITH_GO).text)).toEqual(arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS));
    expect(plan({ ...f, notes: undefined }, WITH_GO).text).toContain('\n PR-01 #901 — stalled: send_message to s01 (no `notes` in the facts: only if none went out for this head):\n    /dispatch note · PR-01 · #901 at aaa: every check that counts passed ');
  });

  it.each<[string, Facts, string]>([
    ['the commit they ran on', { headShas: undefined }, 'checkRuns without headShas for #901, #902, #903, #904, #906, #907: read both in the same moment\n'],
    ['the wakes', { wakes: undefined }, 'checkRuns without wakes: list every /dispatch wake received (an empty list if none)\n'],
  ])('the checks given without %s stop the run, out loud', (_, over, err) => {
    expect(plan({ ...f, ...over }, WITH_GO)).toMatchObject({ status: 2, text: '', err });
  });
});

describe('what was found since the last run', () => {
  it('every write, live fix, alarm and row to add is printed, with its reason', () => {
    const under01 = { relatedTo: ['CUL-9001'] };
    const p = plan(facts({ findings: [
      finding(9101, 'LOUD', under01), finding(9102, 'LOUD', under01), finding(9103, 'neither', { title: 'PR-07 needs a second plug', blocks: ['CUL-9007'], ...under01, surface: 'plug' }),
      finding(9104, 'QUIET', { title: 'A warning never shows', surface: 'home' }),
      finding(9105, 'neither', { title: 'PR-07 cannot build', blocks: ['CUL-9007'], surface: 'printer' }),
      finding(9106, 'LOUD', { blocks: ['CUL-9005'] }),
      finding(9107, 'LOUD', { open: false }),
    ], ...SORTED }), WITH_GO);
    expect(absent(p, [
      'Found since last run: 6 · 1 live fix (CUL-9104, A warning never shows) · 2 blocks PR-07 (proposed below) · 3 parked (3 err loud, 0 polish, 0 other)',
      'Class stop: no surface read for CUL-9101, CUL-9102, CUL-9106, CUL-9107, so they count toward no class (add each one\'s surface to the facts)',
      'Alarm (follow-up): PR-01 has 3 follow-ups in 7 days (CUL-9101, CUL-9102, CUL-9103). Is its design right before another?',
      /^ {4}holds CUL-9103; file a Live harm stopgap issue \(/,
      'No row on the page (door 3 only): ',
      ' CUL-9103 — PR-07 needs a second plug → proposed PR-?, blocks PR-07 · held: third follow-up in 7 days under PR-01',
      ' CUL-9105 — PR-07 cannot build → proposed PR-?, blocks PR-07',
      'Live fixes (door 1, "go CUL-NNN" launches via --row): ',
      /^ CUL-9104 — A warning never shows, Fixture go, unclaimed since 2026-12-23T12:00:00Z; prompt line: if the fix needs a ruling, ship the stopgap first: /,
      'Parked but holding a row ("unlink CUL-NNN"): CUL-9106 — CUL-9005',
      'Sort writes (each with its comment quoting why): ',
      /^ CUL-9104: add label Live harm — tagged QUIET; /,
      ' CUL-9104: add label Waiting on PM — Live harm with no live claim 24 hours after it was filed',
      'The read, per finding:',
      ' CUL-9105 — door 3: tagged neither; blocks on-path PR-07',
    ])).toEqual([]);
  });
});

describe('the core first, then one wave (CUL-3386)', () => {
  const core = ['01', '02', '03', '04', '05', '07'];
  const ship = [9301, 9302].map((n) => finding(n, 'neither', { milestone: 'Before we ship', priority: n - 9299 }));
  const all = (landed: string[], over: Facts = {}) => facts({
    prs: landed.map((r) => merged(r)), findings: ship, ...SORTED, issues: { ...issues, ...Object.fromEntries(ship.map((c) => [c.id, { id: c.id, state: 'Todo', labels: [], blockedBy: [] }])) },
    mainMigrations: ['supabase/migrations/149_before.sql'], project: page(['Done means (rows):', 'Ships at (row): none\n\nDone means (rows):']), ...over,
  });
  const tried = { createdAt: LATER, body: '**/dispatch core** · Fixture go\n\nNothing broke.' };
  it('names what waits while the core is open, and starts the wave on the go once it is done and tried', () => {
    const open = plan(all(['01'], { updates: [tried] }), WITH_GO).text;
    expect(open).toContain('\nThe core: 1 of 6 rows merged\nWaiting for the core, then the wave (up to 4):\n CUL-9301 — Finding 9301: it waits for the core\n');
    expect(open).not.toContain('step 7b, one session each');
    const done = plan(all(core), WITH_GO).text;
    expect(done).toContain('\nThe core is done: all 6 rows merged, the last 2026-12-24T17:00:00.000Z. Offer the PM the phone build this hour');
    expect(done).toContain('**/dispatch core** · Fixture go');
    const wave = plan(all(core, { updates: [tried] }), WITH_GO).text;
    expect(wave).toContain('\nStart now, no word needed (step 7b, one session each):\n CUL-9301 — Finding 9301\n CUL-9302 — Finding 9302\n');
    expect(wave).toMatch(/Arm one check-in: .* in case a session started now says nothing/);
  });
  it('with no go, or a pause, nothing in it starts', () => {
    const none = plan(all(core, { updates: [tried] }), []).text;
    expect(none).toContain('In it, each needing the PM\'s "go CUL-NNN", since no go is live:\n CUL-9301');
    const paused = plan(all(core, { updates: [tried, pausePost('2026-12-24T17:40:00Z')] }), WITH_GO).text;
    expect(paused).toContain('In it, and waiting for the lines above to clear:\n CUL-9301');
    expect(paused).not.toContain('step 7b, one session each');
  });
});

// The command reads these from the repository it runs in, so each case gets a root of its own.
describe('what it reads from the repository, never from the facts', () => {
  const UNDONE = JSON.stringify({ rollbacks: [{ pr: 901, why: 'it broke the build' }, { pr: 850, why: 'another row' }, { pr: 907, why: 'the wrong printer' }] });
  const f = facts({ prs: [merged('01'), merged('07')], rollbacks: [] });
  const [UNDID_01, UNDID_07] = ['\n PR-01 — #901 was rolled back (it broke the build)\n', '\n PR-07 — #907 was rolled back (the wrong printer)\n'];

  it.each([
    ['main\'s own copy, where the checkout is older', { main: UNDONE, tree: NOTHING }],
    ['the checkout\'s, where main\'s is not the ledger', { main: '[]', tree: UNDONE }],
  ])('a merge that was undone frees no row, and its own needs a word, by %s', (_, ledger) => {
    const p = plan(f, WITH_GO, { cwd: checkout(ledger) }).text;
    expect(p).toContain('\nStart now: none\n');
    expect(p).toContain('\n PR-02 — after PR-01, not merged\n');
    expect(p).toContain(UNDID_01);
    expect(p).toContain(UNDID_07);
  });

  // No test clock in these, so the command does as it would for a dispatcher: it asks main first,
  // and reads the machine's own clock.
  it.each([
    ['plan', UNDID_01],
    ['progress', 'PR-01: #901 was rolled back (it broke the build) ("go 01" starts it)'],
  ])('one undone since the last fetch is seen by %s', (command, says) => {
    const cwd = checkout({ main: NOTHING, tree: NOTHING, ahead: UNDONE });
    expect(cli((_, file) => [command, file], { ...f, now: new Date().toISOString() }, WITH_GO, { cwd, clock: null }).text).toContain(says);
  });

  // One chat runs a project to its end, so what merged since it began is on main and not in it.
  describe('a dispatch newer than this chat\'s copy', () => {
    const NEWER = ' Not read, so nothing starts yet: dispatch as it is on main now, newer than this chat\'s copy';
    // The chat's copy is main as it was; main has changed these files since.
    const since = (...files: string[]) => {
      const cwd = checkout({ main: NOTHING, tree: NOTHING, ahead: NOTHING });
      const origin = git(cwd, ['remote', 'get-url', 'origin']);
      git(cwd, ['fetch', '--quiet', 'origin', 'main']);
      git(cwd, ['update-ref', 'HEAD', 'FETCH_HEAD']);
      for (const rel of files) git(origin, ['update-index', '--add', '--cacheinfo', `100644,${git(origin, ['hash-object', '-w', '--stdin'], 'newer')},${rel}`]);
      git(origin, ['update-ref', 'refs/heads/main', git(origin, ['commit-tree', git(origin, ['write-tree']), '-p', 'refs/heads/main', '-m', 'a fix'])]);
      return cwd;
    };
    const asks = (cwd: string) => plan({ ...f, now: new Date().toISOString() }, WITH_GO, { cwd, clock: null }).lines.filter((l) => l.startsWith(NEWER));

    it('is taken in before anything starts, and what it changed in these rules is read', () => {
      const cwd = since('.claude/commands/dispatch.md', 'scripts/dispatch/plan.ts', 'scripts/steward/checks.ts');
      expect(asks(cwd)).toEqual([`${NEWER} (.claude/commands/dispatch.md and 2 more). Take it in: \`git merge --no-edit origin/main\`, then read what that changed in these rules: \`git diff ORIG_HEAD HEAD -- .claude/commands/dispatch.md\`. Then run this again`]);
      git(cwd, ['reset', '--quiet', '--hard']);
      git(cwd, ['merge', '--quiet', '--no-edit', 'origin/main']);
      expect(git(cwd, ['diff', '--name-only', 'ORIG_HEAD', 'HEAD', '--', '.claude/commands/dispatch.md'])).toBe('.claude/commands/dispatch.md');
      expect(asks(cwd)).toEqual([]);
    });
    it('is said for one file alone, and not for the app\'s, or for a test', () => {
      expect(asks(since('scripts/dispatch/plan.ts'))).toEqual([`${NEWER} (scripts/dispatch/plan.ts). Take it in: \`git merge --no-edit origin/main\`. Then run this again`]);
      expect(asks(since('app/index.tsx', 'scripts/dispatch/plan.test.ts'))).toEqual([]);
    });
  });

  it('where main cannot be asked, or the facts are old by this machine\'s clock, nothing starts', () => {
    const p = plan(f, WITH_GO, { cwd: checkout({ main: NOTHING, tree: NOTHING }), clock: null }).text;
    expect(p).toContain('\n Not read, so nothing starts yet: which merges were undone on main (`git fetch origin main` failed here, or scripts/steward/rollbacks.json is not on it)\n');
    expect(p).toContain('\n Not read, so nothing starts yet: whether main has a newer dispatch than this chat\'s copy (`git diff HEAD...origin/main` failed here)\n');
    expect(p).toMatch(/\n Not read, so nothing starts yet: (?:anything after 2026-12-24T18:00:00Z, \d+ minutes ago by this machine's clock|the facts' time, 2026-12-24T18:00:00Z, is ahead of this machine's \()/);
    expect(p).not.toContain('Start now, no word needed');
  });

  it.each([
    ['which flags take an allowlist', 'supabase/functions/_shared/engineFlags.ts', 'could not read ALLOWLIST_FLAG_KEYS and ENGINE_KEYS from the code\n'],
    ['which files of lib/ production runs', 'supabase/functions/print/index.ts', 'could not read supabase/functions, so nothing says which lib/ files production runs\n'],
  ])('%s is never guessed: with one file of the code gone the run stops', (_, without, err) => {
    const told = facts({ allowlistKeys: ['a_key_the_facts_name'], productionLib: ['lib/ink.ts'] });
    expect(plan(told, WITH_GO, { cwd: checkout({ tree: NOTHING, without }) })).toMatchObject({ status: 2, text: '', err });
  });
});

// What a session has just after the platform shortened it: the mark, a summary, and its command cut
// where the platform's limit falls, in the middle of a line. What is gone says who may merge.
const RULES = fs.readFileSync(path.join(REPO, '.claude/commands/dispatch.md'), 'utf8');
const GIVEN = RULES.slice(0, RULES.indexOf('# /dispatch') + 60_000);
const CUT = GIVEN.split('\n').length;
const REST = RULES.split('\n').slice(CUT - 1).map((l, i) => `${CUT + i}\t${l}`).join('\n');
const SHORTENED = [shortenedLine('2026-12-24T17:58:00Z'), summaryLine('2026-12-24T17:58:01Z', 'The PM typed "stop".'), givenBackLine('2026-12-24T17:58:02Z', GIVEN.slice(GIVEN.indexOf('# /dispatch')))];
const readAgain = (what: string) => `Read again: this chat was shortened, and its rules did not all come back. Read ${what} before you do anything else.`;

// R2, "Done when": a dispatcher past 150K launches a row the PM named and starts no
// replacement first, and one that has just been shortened launches the next row correctly.
describe('the size of the session never stops a launch', () => {
  it('at 950K tokens it starts the row, posts every line that is kept, and speaks of no other chat', () => {
    const wake = { prompt: `/dispatch wake · ${ALIAS} · check-in`, nextRunAt: '2026-12-24T19:00:00Z' };
    const triggers = [wake, { ...wake, nextRunAt: '2026-12-24T18:45:00Z', session: OLD }]; // the last one is another session's
    const full = saidLine(9, '2026-12-24T17:59:00Z', 'Reading.', { message: { role: 'assistant', content: [{ type: 'text', text: 'Reading.' }], usage: { cache_read_input_tokens: 950_000 } } });
    const p = plan(facts({ triggers, teach: '3' }), [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'skip 07'), full]).text;
    expect(p).toContain(STARTS_01);
    expect(closing(p)).toEqual(lines({ Teach: 'PR-03', 'Check-in': '2026-12-24T19:00:00Z', Go: GO, 'Left out': 'PR-07 (2026-12-24T17:00:00Z)', 'Read to': `${SELF} · ${id(8)} · 2026-12-24T17:00:00Z` }));
    expect(p).not.toMatch(/hand over|Successor|new session/i);
  });

  it('just shortened, it still holds the go and starts the next row, and first of all asks for the rest of its rules', () => {
    const f = facts({ prs: [merged('01'), merged('07')] });
    const p = plan(f, [...WITH_GO, ...SHORTENED]);
    expect(p.lines[1]).toBe(readAgain(`.claude/commands/dispatch.md from line ${CUT} to its end`));
    expect(p.text).toContain('\nStart now, no word needed: PR-02, PR-03, PR-04\n');
    expect(p.text).not.toContain('\n Paused:');
    // Once it has them it is not asked again, and nor is a chat the project has left.
    expect(plan(f, [...WITH_GO, ...SHORTENED, fileLine(LATER, REST)]).text).toBe(p.text.replace(`${p.lines[1]}\n`, ''));
    const moved = plan(facts({ updates: [update('2026-12-24T17:00:00Z', { Dispatcher: NEXT })], sessions: { [NEXT]: 'working' } }), [HELLO, ...SHORTENED]);
    expect(moved.lines[1]).toMatch(/^Moved: /);
  });

  // CUL-3703: in 12 of 77 a note or a post went out before the rules were back.
  it('just shortened, it prints no note to send until they are', () => {
    const due = REQUIRED_CHECKS.map((name) => ({ name, status: 'completed', conclusion: 'success', completed_at: '2026-12-24T17:20:00Z' }));
    const f = facts({
      prs: [pull('07', { mergeable: true, lastCommitAt: '2026-12-24T16:40:00Z' }), merged('01', { body: 'No record.', mergedAt: '2026-12-24T17:30:00Z' })],
      launches: [started('01', 's1'), started('07', 's7')], sessions: { s1: 'completed', s7: 'completed' }, needsAction: { s1: null, s7: null }, titles: { s1: 'One' },
      headShas: { 907: 'eee', 901: 'abcdef1234' }, checkRuns: { 907: due }, wakes: [], notes: [],
    });
    const cut = plan(f, [...WITH_GO, ...SHORTENED]).text;
    expect(cut).not.toContain('/dispatch note');
    expect(cut).toContain('stalled; its note is printed once the rules are read (Read again, above)');
    expect(cut).toContain('says who approved it; its note is printed once the rules are read (Read again, above)');
    const whole = plan(f, [...WITH_GO, ...SHORTENED, fileLine(LATER, REST)]).text;
    expect(whole).toContain('    /dispatch note · PR-07 · ');
    expect(whole).toContain('    /dispatch note · PR-01 · ');
  });

  it('on the loose ends the rules of the sweep are asked for too', () => {
    const p = plan(facts({ project: { ...PROJECT, name: 'Loose ends' } }), [HELLO, ...SHORTENED, fileLine(LATER, REST)]);
    expect(p.lines[1]).toBe(readAgain('.claude/commands/sweep.md from line 1 to its end'));
  });
});

describe('the progress update', () => {
  const says = (text: string, label: string) => text.split('\n').find((l) => l.startsWith(`${label}: `));

  it('says what moved, what is ready and how long the rest takes at the pace so far', () => {
    // Nothing of this project has merged yet, so the pace is the other project's.
    const theirs = ['01', '02', '03'].map((r) => ({ row: r, branch: `claude/weight-pr${r}-12241606` }));
    const f = facts({
      others: [other('Weight')], issues: ADDED,
      launches: [started('01', 's1'), ...theirs.map((x) => started(x.row, `w${x.row}`, { ...WEIGHTS, branch: x.branch }))], sessions: { s1: 'working', ...inState('completed', ['w01', 'w02', 'w03']) },
      prs: theirs.map((x) => merged(x.row, { number: Number(x.row), title: `Weight PR-${x.row}: x`, headRef: x.branch, mergedAt: '2026-12-24T17:36:00Z' })),
      wakes: [{ session: 's1', kind: 'stopped', reason: 'your word on its plan', at: '2026-12-24T17:10:00Z' }],
    });
    expect(absent({ lines: progress(f, WITH_GO).split('\n') }, [
      /^Progress: 0 of 7 merged .* · 1 in flight$/,
      'Scope: 6 planned · 7 now (+1 added this week)',
      'Moved since Dec 23 12:00 CT: stopped PR-01 (your word on its plan) · launched PR-01',
      /^Next: ready now: PR-07 · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · /,
      'On you: nothing',
      /^Estimate: 6 rows to run ≈ 1 round of 6 slots .*\(basis: 3 merged launches repo-wide \(only 0 here\).*; not counted: 1 waiting on you/,
    ])).toEqual([]);
  });

  it.each<[string, Facts, string[], string, string, string[]]>([
    ['paused, with one row named since', {}, [...WITH_GO, typedLine(8, LATER, 'pause'), typedLine(9, '2026-12-24T17:45:00Z', 'go 07')], 'ready now: PR-07 · on your "go project" (it is paused): PR-01', ASKS_AGAIN, arm('2026-12-24T18:05:00Z', 'Dec 24 12:05', 'PR-07 can start, and this update starts nothing')],
    ['stopped by a broken main', { mainRuns: [mainRun('failure', LATER, 'abcdef1234')] }, WITH_GO, 'on what stopped the go: PR-01, PR-07', `paused: ${RED_ENDS}`, arm('2026-12-24T19:00:00Z', 'Dec 24 13:00', 'main may be green again')],
    ['held for the night', { now: '2026-12-25T05:00:00Z' }, WITH_GO, 'on 7 AM: PR-01, PR-07', 'nothing', arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', 'rows wait for the morning')],
    // Each project's rows start at a minute of its own.
    ['ready at 07:45', { now: '2026-12-25T13:45:00Z', mainRuns: [mainRun('success', '2026-12-25T13:00:00Z')], others: [other('Early')], launches: [started('01', 'w1', { project: 'Early', issue: 'CUL-8001', branch: 'claude/early-pr01-12241606' })], sessions: { w1: 'working' } }, WITH_GO, 'ready now: PR-01, PR-07', 'nothing', arm('2026-12-25T14:01:00Z', 'Dec 25 08:01', 'PR-01, PR-07 can start, and this update starts nothing')],
    ['short of a read', { mainRuns: undefined }, WITH_GO, 'on dispatch settling it first: PR-01, PR-07', 'nothing', ["Not read, so nothing starts yet: main's newest finished CI run (the `mainRuns` fact)", ...arm('2026-12-24T18:05:00Z', 'Dec 24 12:05', 'nothing starts before the lines above are read')]],
    ['with no go yet', {}, [HELLO], 'ready now: PR-01, PR-07', '"go project", to start its rows', []],
  ])('of a project that is %s says what the run and the Board say', (_, over, record, ready, ask, look) => {
    const p = progress(facts({ index: 'CUL-9900', ...over }), record);
    expect(says(p, 'Next')).toBe(`Next: ${ready} · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05`);
    expect(says(p, 'On you')).toBe(ask === 'nothing' ? 'On you: nothing' : `On you: ${ask} → CUL-9900`);
    expect(p.split('\n').slice(6)).toEqual([...(look.length ? ['', ...look] : []), '']); // under its six lines, and none of them
  });

  it('of a chat just shortened asks for the rest of its rules under it', () => {
    const p = progress(facts(), [...WITH_GO, ...SHORTENED]).split('\n').slice(6);
    expect(p.slice(0, 2)).toEqual(['', readAgain(`.claude/commands/dispatch.md from line ${CUT} to its end`)]);
  });

  // The routine that wakes a chat every morning outlives the project's move to another one.
  it('of a project another chat runs now is that chat\'s to send, and this one\'s routine ends', () => {
    const updates = [update('2026-12-24T17:00:00Z', { ...AFTER_GO, Dispatcher: NEXT })];
    const theirs = facts({ updates, sessions: { [NEXT]: 'working' } });
    const MOVED = `Moved: ${NEXT} runs this project now. Post nothing here.\n`;
    expect(progress(theirs, WITH_GO)).toBe(`${MOVED}This chat's "/dispatch progress · ${ALIAS}" routine is retired: name it to the PM, whose word turns it off.\n`);
    expect(progress(facts({ updates }), WITH_GO)).toBe(`${MOVED}Not read: whether ${NEXT} still runs this project (get_session, into \`sessions\`; "gone" when there is none or it is archived). Make that read, then run progress again.\n`);
  });

  // The update starts nothing, sends no note and writes nothing on the page. What any of that would
  // move now is looked at the same morning: the next update would only find it again.
  const again = (why: string) => arm('2026-12-24T18:05:00Z', 'Dec 24 12:05', why);
  const due = REQUIRED_CHECKS.map((name) => ({ name, status: 'completed', conclusion: 'success', completed_at: '2026-12-24T17:20:00Z' }));
  const idle07: Facts = { prs: [pull('07', { mergeable: true, lastCommitAt: '2026-12-24T16:40:00Z' })], launches: [started('01', 's1'), started('07', 's7')], sessions: { s1: 'working', s7: 'completed' }, needsAction: { s7: null }, headShas: { 907: 'eee' }, checkRuns: { 907: due } };
  const settling = page(['| The third printer | PR-02 |', '| The third printer | CUL-9800 merged |']);
  it.each<[string, Facts, string[], (string | RegExp)[]]>([
    ['a go nobody has checked yet', {}, UNPROVEN, ['A go is found and not checked yet. Make these reads, then run progress again:', /^ get_event/, /^ get_event/, ...again('a go is found and not checked yet')]],
    ['a fact that was not read', { claims: undefined }, WITH_GO, [/^Not read, so nothing starts yet: .*`claims`/, ...again('nothing starts before the lines above are read')]],
    ['a session that sits idle on checks that passed', idle07, WITH_GO, again('PR-07 sits idle and gets its note')],
    ['one whose checks nobody read', { ...idle07, checkRuns: {} }, WITH_GO, ['Not read, so nobody knows what it waits for: PR-07 #907 sits idle, and its checks were not read (`checkRuns`)', ...again('the lines above were not read')]],
    // GitHub works it out when somebody asks, and this morning's read is the first to.
    ['one GitHub had not worked out by morning', { ...idle07, prs: [pull('07', { mergeable: null, lastCommitAt: '2026-12-24T12:40:00Z' })], checkRuns: { 907: due.map((c) => ({ ...c, completed_at: '2026-12-24T13:00:00Z' })) } }, WITH_GO, ['Not read, so nobody knows what it waits for: PR-07 #907 sits idle, and GitHub had not worked out whether it can merge when it was asked, and has by the next read (`mergeable`)', ...again('the lines above were not read')]],
    // It said "On you: nothing" of a merge that was the PM's, and named no read.
    ['a pull request here, with no checks read at all', { ...idle07, checkRuns: undefined, headShas: undefined, wakes: undefined }, WITH_GO, ['Not read, so nobody knows whose move #907 is: `checkRuns`; `headShas` of #907; `wakes`', ...again('the lines above were not read')]],
    ['the same, with the commit they ran on left out', { ...idle07, headShas: undefined }, WITH_GO, ['Not read, so nobody knows whose move #907 is: `headShas` of #907', ...again('the lines above were not read')]],
    ['the same, with the wakes left out', { ...idle07, wakes: undefined }, WITH_GO, ['Not read, so nobody knows whose move #907 is: `wakes`', ...again('the lines above were not read')]],
    ['the same, with that left out of another one\'s', { ...idle07, checkRuns: { ...idle07.checkRuns as object, 950: due } }, WITH_GO, ['Not read, so nobody knows whose move #907 is: `headShas` of #950', ...again('the lines above were not read')]],
    ['checks not read, where no pull request here is open', { ...idle07, prs: [merged('07')], checkRuns: undefined }, WITH_GO, arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS)],
    ['checks not read, where the open one is another project\'s', { others: [other('Weight')], prs: [pull('01', { title: 'Weight PR-01: x', headRef: WEIGHTS.branch })], launches: [started('01', 's1'), started('07', 's7'), started('01', 'w1', WEIGHTS)], sessions: { ...inState('working', ['s1', 's7']), w1: 'completed' }, checkRuns: undefined }, WITH_GO, arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS)],
    ['a note that is due, with the ones it sent left out', { ...idle07, notes: undefined }, WITH_GO, ['Not read, so a note may go out twice: the ones already sent (`notes`)', ...again('the lines above were not read')]],
    ['the ones it sent left out, where none is due', { ...idle07, prs: [], sessions: inState('working', ['s1', 's7']), notes: undefined }, WITH_GO, arm('2026-12-25T13:30:00Z', 'Dec 25 07:30', WAITS)],
    ['a line of the page that is dispatch\'s to put right', { ...idle07, prs: [], sessions: { s1: 'working', s7: 'working' }, project: settling }, WITH_GO, again('dispatch has lines to put right')],
    ['the same, while the PM has paused it', { project: settling, claims: undefined }, [...WITH_GO, typedLine(8, LATER, 'pause')], []],
    // With no go the list is what it asks the PM for, and that goes out only once these are done: "On you: nothing" was all it said.
    ['a line of the page that holds the list back, with no go and nothing picked', { project: page(['| The third printer | PR-02 |', '| The third printer | PR-02 |\n| 8th | CUL-9008 | The eighth printer | — | A |']) }, [HELLO], again('dispatch has lines to put right')],
    ['one that holds no list back, with no go and nothing picked', { project: settling }, [HELLO], []],
    ['a fact that was not read, with no go and nothing picked', { claims: undefined }, [HELLO], [/^Not read, so nothing starts yet: .*`claims`/, ...again('nothing starts before the lines above are read')]],
    // No go can be offered there, so it asks for a row's number: the morning after main changed dispatch, it asked for nothing.
    ['the same, on a page with no Done means line', { claims: undefined, project: { ...PROJECT, description: PAGE.replace(/^Done means.*$/m, '') } }, [HELLO], [/^Not read, so nothing starts yet: .*`claims`/, ...again('nothing starts before the lines above are read')]],
    ['the same, where no row can start before those in work have merged', { claims: undefined, prs: [pull('01'), pull('07')] }, [HELLO], [/^Not read, so nothing starts yet: .*`claims`/, ...again('nothing starts before the lines above are read')]],
    ['the same, on a project with no go that has nothing left to start', { claims: undefined, prs: ['01', '02', '03', '04', '05', '07'].map((r) => merged(r)) }, [HELLO], []],
    ['words nobody has placed, with no go', {}, [HELLO, typedLine(8, LATER, 'can we wait with the last one')], [/^Not read, so nothing starts yet: "can we wait with the last one"/, ...again('nothing starts before the lines above are read')]],
    ['a fact that was not read, with no go, while the PM has paused it', { claims: undefined, updates: [pausePost(LATER)] }, [HELLO], []],
    ['nothing, where the list for a go stands ready', {}, [HELLO], []],
    ['the same, with one row picked', { project: settling, claims: undefined }, QUEUED, [/^Not read, so nothing starts yet: .*`claims`/, ...again('nothing starts before the lines above are read')]],
    ['the same, with that row paused', { project: settling, claims: undefined }, [...QUEUED, typedLine(8, LATER, 'pause')], []],
    ['words nobody has placed', {}, [...WITH_GO, typedLine(8, LATER, 'can we wait with the last one')], [/^Not read, so nothing starts yet: "can we wait with the last one"/, ...again('nothing starts before the lines above are read')]],
    ['a row whose issue was half read', { launches: [started('01', 's1')], sessions: { s1: 'working' }, issues: { ...issues, 'CUL-9007': issue(7, { labels: undefined }) } }, WITH_GO, again('dispatch has lines to put right')],
    ['nothing, where a row waits for the PM alone', { prs: [...['01', '02', '03', '04', '05'].map((r) => merged(r)), merged('07')] }, WITH_GO, []],
  ])('says under it what it leaves undone, and books a look for it: %s', (_, over, record, under) => {
    const said = progress(facts(over), record).split('\n').slice(6).filter(Boolean);
    expect(said).toEqual(under.map((u) => (typeof u === 'string' ? u : expect.stringMatching(u))));
  });

  it('of a project with no table counts its issues, and names the ones picked and the ones that wait for the PM', () => {
    const listed = (n: number, stateType: string, over: object = {}) => ({ id: `CUL-900${n}`, stateType, milestone: 'One', ...over });
    const projectIssues = [
      listed(1, 'completed', { createdAt: '2026-11-01T00:00:00Z' }), listed(2, 'unstarted', { createdAt: '2026-12-23T00:00:00Z' }),
      listed(3, 'unstarted', { labels: ['Waiting on PM'] }), listed(4, 'completed', { labels: ['Waiting on PM'] }),
    ];
    const p = progress(facts({ project: { ...PROJECT, description: 'Alias: Fixture go\n' }, projectIssues, progressSince: '2026-12-24T16:30:00Z' }), [HELLO, typedLine(7, LATER, 'go CUL-9002')]);
    expect(p).toMatch(/^Progress: 2 of 4 merged/);
    expect(says(p, 'Scope')).toBe('Scope: no Done means line · 4 now (+1 added this week)');
    expect(says(p, 'Moved since Dec 24 10:30 CT')).toBeDefined();
    expect(says(p, 'Next')).toBe('Next: ready now: CUL-9002');
    expect(says(p, 'On you')).toBe('On you: CUL-9003 (Waiting on PM)');
  });
});

describe('the commands beside plan, and how each one ends', () => {
  // A merge closes every issue whose id is whole in the PR's text (CUL-1397).
  it('text bound for a PR breaks every issue id but the ones that PR finishes', () => {
    // PR-01 and PR-07 wait for the PM, and say so though the one place is taken.
    const asked = { labels: ['Waiting on PM'] };
    const f = facts({ cap: 1, launches: [started('06', 's6')], sessions: { s6: 'working' }, issues: { ...issues, 'CUL-9001': issue(1, asked), 'CUL-9007': issue(7, asked) } });
    const p = plan(f, WITH_GO, {}, '--for-pr', 'CUL-9001').text;
    expect(p).toContain('\n PR-01 — CUL-9001 waits for your answer\n PR-07 — CUL\u20119007 waits for your answer\n');
    expect(p).not.toMatch(/CUL-900[2-7]/);
    const text = progress(f, WITH_GO, '--for-pr', 'CUL-9001');
    expect(looks(text)).toEqual([]);
    expect(text).toContain('\nOn you: PR-01: CUL-9001 waits for your answer ("go 01" starts it); PR-07: CUL\u20119007 waits for your answer ("go 07" starts it)');
  });

  it('a Board is checked before it is written: 0 as printed, 1 when its heading, its stamp or a mark on its path is wrong', () => {
    const from = kickoff.lines.indexOf('## Board');
    const printed = kickoff.lines.slice(from, kickoff.lines.findIndex((l) => l.startsWith('* **Waves done:**')) + 1).join('\n');
    const check = (text: string, over: Facts = {}) => cli((put, file) => ['check-board', put('board.md', text), file], facts(over), [HELLO]);
    expect(check(printed)).toMatchObject(OK);
    const wrong = `${printed.replace('## Board', '## The board').replace(NOON, '2026-12-24T19:00:00Z')}\n**Critical paths:** main: PR-01 → PR-02 ✓ → PR-05`;
    expect(check(wrong, { prs: [merged('01')] })).toMatchObject(refused(
      'the first line is not "## Board"', `the stamp 2026-12-24T19:00:00Z is ahead of the clock (${NOON})`,
      'PR-01 has merged and carries no ✓ on the critical path', 'PR-02 carries a ✓ and has not merged',
    ));
  });

  it('the readout at the end counts what was typed against what merged, with the page in a file of its own', () => {
    const file = path.join(dir, 'page.md');
    fs.writeFileSync(file, PAGE);
    const run = { inputs: [{ at: TYPED, text: 'go project' }, { at: LATER, text: '(a)', row: '07' }] };
    const p = cli((_, f) => ['readout', f], facts({ project: { ...PROJECT, description: undefined, descriptionFile: file }, prs: [merged('01'), merged('07')], run }), WITH_GO);
    expect(p.lines.slice(0, 3)).toEqual(['Readout · Fixture go', 'Merged with no input: PR-01 (1 of 2 merged)', 'Typed inputs: 2 in total · the run 1 · PR-07 1']);
  });

  it.each<[string, (file: string) => string[], Facts, RegExp]>([
    ['a command it does not know', (file) => ['launch', file], {}, /^usage: cli\.ts plan <facts\.json> \[--row\]/],
    ['a plan with no facts', () => ['plan'], {}, /^usage: cli\.ts plan <facts\.json> \[--row\]/],
    ['a project with no page', (file) => ['plan', file], { project: { ...PROJECT, description: undefined } }, /^no description for Fixture go/],
    ['a readout with no `run` in the facts', (file) => ['readout', file], {}, /^readout needs `run` in the facts file\n$/],
  ])('%s ends with 2 and says why, with nothing printed to act on', (_, args, over, err) => {
    expect(cli((__, file) => args(file), facts(over), null)).toMatchObject({ status: 2, text: '', err: expect.stringMatching(err) });
  });
});
