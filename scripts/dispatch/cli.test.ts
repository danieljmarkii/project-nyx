// The command line, run as the dispatcher runs it: a facts file and the session's own record
// go in, text comes out (CUL-3367, R2 and R6). The rules are proven beside their modules;
// this proves they are wired, in the order a dispatcher reads them. A start that is held is
// proven by the line that says why: a hold nobody can read is as bad as none.

import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { OLD, SELF, id, meterEvent, callLines, notFoundLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, SEEDED, typedLine, webEvent } from './fixtures/record.ts';
import type { PlanInput } from './plan.ts';
import type { RawEvent } from './record.ts';
import type { CheckRun } from './stall.ts';
import type { RawPost, Trigger } from './status.ts';
import { REQUIRED_CHECKS, SIM_CHECK } from '../steward/checks.ts';

const REPO = path.resolve(__dirname, '../..');
const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
const ALIAS = 'Fixture go';
const NEXT = 'session_01Successor';
const NOON = '2026-12-24T18:00:00Z'; // noon in Chicago
const OFFERED = '2026-12-24T16:00:00Z';
const TYPED = '2026-12-24T16:05:00Z';
const LATER = '2026-12-24T17:30:00Z';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-cli-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Extra = {
  updates?: RawPost[];
  mainRuns?: unknown;
  needsAction?: Record<string, string>;
  go?: unknown;
  queued?: string[];
  heard?: Record<string, string>;
  triggers?: Trigger[];
  checkRuns?: Record<string, CheckRun[]>;
  headShas?: Record<string, string>;
};
type Facts = Partial<PlanInput> & Extra;
const GREEN = [{ status: 'in_progress', conclusion: null, head_sha: 'bbb', created_at: '2026-12-24T17:55:00Z' }, { status: 'completed', conclusion: 'success', head_sha: 'aaa', created_at: '2026-12-24T17:30:00Z' }];
const issue = (n: number, over: object = {}) => ({ id: `CUL-900${n}`, state: 'Todo', labels: [], blockedBy: [], ...over });
const issues: PlanInput['issues'] = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`CUL-900${i + 1}`, issue(i + 1)]));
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
const headRef = (row: string) => `claude/fixture-go-pr${row}-12241606`;
const merged = (n: number, row: string) => ({ number: n, title: `${ALIAS} PR-${row}: x`, state: 'merged' as const, headRef: headRef(row), createdAt: TYPED, mergedAt: '2026-12-24T17:00:00Z' });
const started = (row: string, session: string | undefined, over: object = {}) => ({ project: ALIAS, row, issue: `CUL-90${row}`, session, branch: headRef(row), at: '2026-12-24T16:06:00Z', how: 'go' as const, ...over });

// A run update as Linear gives it, with every closing line; a case names the ones it is about.
const LINES = { Dispatcher: SELF, Teach: 'none', 'Check-in': 'none', Go: 'none', Paused: 'none', 'Left out': 'none', Queued: 'none' };
const update = (createdAt: string, lines: Partial<typeof LINES & { Successor: string }> = {}, ...launches: string[]) => ({
  createdAt,
  body: ['**/dispatch run**', '', ...launches, '', ...Object.entries({ ...LINES, ...lines }).map(([k, v]) => `${k}: ${v}`)].join('\n'),
});

const pausePost = (says: string) => `**/dispatch pause** · ${ALIAS} · ${says}`;

type Run = { session?: string; clock?: string | null; cwd?: string };
let runs = 0;
// `record`: the session's own file, or null for a machine with none. The clock is the facts'
// own time unless a case is about it; null leaves the command its machine's. The zone the suite
// runs in goes along, since every hour here is Chicago's wherever that is.
function cli(args: (at: (name: string, text: string) => string, factsFile: string) => string[], f: Facts, record: string[] | null, { session = SELF, clock = f.now, cwd = REPO }: Run = {}) {
  const home = path.join(dir, `run-${++runs}`);
  const projects = path.join(home, '.claude', 'projects', 'repo');
  fs.mkdirSync(projects, { recursive: true });
  if (record) fs.writeFileSync(path.join(projects, 'local-1.jsonl'), `${record.join('\n')}\n`);
  const put = (name: string, text: string) => {
    fs.writeFileSync(path.join(home, name), text);
    return path.join(home, name);
  };
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(__dirname, 'cli.ts'), ...args(put, put('facts.json', JSON.stringify(f)))], {
    cwd,
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH, TZ: process.env.TZ, HOME: home, CLAUDE_CODE_SESSION_ID: 'local-1', CLAUDE_CODE_REMOTE_SESSION_ID: session.replace('session_', 'cse_'), DISPATCH_CLOCK: clock ?? undefined },
  });
  return { status: out.status, text: out.stdout, err: out.stderr, lines: out.stdout.trimEnd().split('\n') };
}
const plan = (f: Facts, record: string[] | null, run?: Run, ...flags: string[]) => cli((_, file) => ['plan', file, ...flags], f, record, run);
const checkUpdate = (text: string, f: Facts, record: string[] | null, run?: Run) => cli((put, file) => ['check-update', put('update.md', text), file], f, record, run);
const closing = (text: string) => text.split('\n').filter((l) => /^ {2}(Dispatcher|Teach|Check-in|Go|Paused|Left out|Queued):/.test(l)).map((l) => l.trim());
const updateOf = (text: string) => ['**/dispatch run**', '', ...closing(text)].join('\n');
const offerIn = (lines: string[]) => lines.slice(lines.indexOf('--- offer ---') + 1, lines.indexOf('--- end offer ---')).join('\n');
const rowsOffered = (offer: string) => [...offer.matchAll(/^\* PR-(\w+) · /gm)].map((m) => m[1]);

// The session prints the kickoff's offer, as the command line gave it.
const HELLO = saidLine(1, '2026-12-24T15:59:00Z', 'Reading the page.', { parentUuid: null }); // the record's first line
const kickoff = plan(facts(), [HELLO]);
const OFFER = offerIn(kickoff.lines);
const SAID = `Here is where the project stands.\n\n${OFFER}`;
const said = saidLine(2, OFFERED, SAID);
const reads = (go = phoneEvent(3, TYPED, 'Go project')) => readLines(SELF, saidEvent(2, OFFERED, SAID), go);
const WITH_GO = [HELLO, said, typedLine(3, TYPED, 'Go project'), ...reads()];
const GO = `${SELF} · offer ${id(2)} · go ${id(3)}`;
const STARTS_BOTH = '\nStart now, no word needed: PR-01, PR-07\n';
const STARTS_01 = '\nStart now, no word needed: PR-01\n';

describe('one go, from the offer to the next session', () => {
  it('with no go it offers the project last, as the one thing asked, and starts nothing', () => {
    expect(kickoff.status).toBe(0);
    expect(kickoff.text).toContain('\nOne go: none\n');
    expect(kickoff.text).not.toMatch(/Start now/);
    expect(kickoff.text).toContain('\nProposed, each needing a pick (rank order): PR-01\nRecommended: the offer at the end, and nothing beside it\n');
    expect(kickoff.text).toContain('\nBoard (digest; parses):\n');
    expect(kickoff.text).toContain('\n* **Needs you:** "go project", to start its rows\n');
    expect(kickoff.lines.at(-1)).toBe('--- end offer ---');
    expect(OFFER).toMatch(/^\*\*Go project · Fixture go\*\* · https:/);
    expect(rowsOffered(OFFER)).toEqual(['01', '02', '03', '04', '05', '07']);
    expect(closing(kickoff.text)).toEqual([`Dispatcher: ${SELF}`, 'Teach: none', 'Check-in: none', 'Go: none', 'Paused: none', 'Left out: none', 'Queued: none']);
  });

  it('a typed go is found, and starts nothing until the platform\'s copies are read', () => {
    const p = plan(facts(), [HELLO, said, typedLine(3, TYPED, 'Go project')]);
    expect(p.text).toContain(`One go: found, not checked yet.`);
    expect(p.text).toContain(` get_event · session_id ${SELF} · event_uuid ${id(2)}\n get_event · session_id ${SELF} · event_uuid ${id(3)}`);
    expect(p.text).not.toMatch(/Start now/);
    // Nor is it asked for again.
    expect(p.text).not.toContain('--- offer ---');
  });

  it.each([
    ['on a phone', typedLine(3, TYPED, 'Go project'), phoneEvent(3, TYPED, 'Go project')],
    ['on the web', typedLine(3, TYPED, 'go project'), webEvent(3, TYPED, 'go project')],
    ['while the session was working', queuedLine(3, TYPED, 'go project'), webEvent(3, TYPED, 'go project')],
  ])('typed %s and proven, it starts every ready row, a first run included', (_, line, event) => {
    const p = plan(facts(), [HELLO, said, line, ...reads(event)]);
    expect(p.status).toBe(0);
    expect(p.lines.slice(1, 5)).toEqual([
      `One go: typed ${TYPED} in ${SELF}, covering 6 rows`,
      ' Note: the weekly usage meters were not read: list_events on this session, kinds ["rate_limit_event"], limit 100; none in it, the same with before_id set to its first_id',
      'Start now, no word needed: PR-01, PR-07',
      ' PR-01  The first printer  · build',
    ]);
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-06'); // off the path
    expect(p.text).toContain('\n* **Next:** PR-01 (starts by itself); PR-07 (starts by itself); PR-06 (proposed); ');
    expect(p.text).not.toContain('--- offer ---');
    expect(closing(p.text)).toContain(`Go: ${GO}`);
  });

  it('a go the platform keeps under another id is looked for in the session\'s own list, as far back as it takes', () => {
    const lost = [HELLO, said, typedLine(3, TYPED, 'Go project'), ...readLines(SELF, saidEvent(2, OFFERED, SAID)), ...notFoundLines(SELF, 3)];
    const listed = (ev: RawEvent, over: object) => [...lost, ...callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40 }, { data: [ev], ...over }, '2026-12-24T17:50:00Z')];
    const asks = (before = '') => ` list_events · session_id ${SELF} · kinds ["user"] · limit 40${before} (the platform keeps the message under another id)`;
    expect(plan(facts(), lost).lines).toContain(asks());
    expect(plan(facts(), listed(phoneEvent(78, '2026-12-24T17:20:00Z', 'thanks'), { has_more: true, first_id: 'ev_1' })).lines).toContain(asks(' · before_id ev_1'));
    const found = plan(facts(), listed(phoneEvent(77, '2026-12-24T16:05:20Z', 'Go project'), { has_more: false })).text;
    expect(found).toContain(STARTS_BOTH);
    expect(closing(found)).toContain(`Go: ${SELF} · offer ${id(2)} · go ${id(77)}`);
  });

  it('typed after the facts were read, it counts by the machine\'s clock and is never asked for twice', () => {
    const p = plan(facts({ now: '2026-12-24T16:04:00Z' }), WITH_GO, { clock: '2026-12-24T16:06:00Z' });
    expect(p.text).toContain(STARTS_BOTH);
    expect(p.text).not.toContain('--- offer ---');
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
    const f = facts({ updates: [update('2026-12-24T16:30:00Z', { Successor: NEXT, Go: GO, 'Left out': 'PR-07' })] });
    // Neither the pointer nor the rows taken out are dropped while its reads are not made.
    const carried = [`Dispatcher: ${NEXT}`, `Go: ${GO}`, 'Left out: PR-07'];
    const before = plan(f, [HELLO], { session: NEXT }).text;
    expect(before).toContain(` get_event · session_id ${SELF} · event_uuid ${id(2)}\n get_event · session_id ${SELF} · event_uuid ${id(3)}\n`);
    expect(before).not.toMatch(/Start now/);
    expect(closing(before)).toEqual(expect.arrayContaining(carried));
    const after = plan(f, [HELLO, ...reads()], { session: NEXT }).text;
    expect(after).toContain(STARTS_01);
    expect(closing(after)).toEqual(expect.arrayContaining(carried));
  });

  // The predecessor's words, read by the pointer its run update carries.
  const theirs = [HELLO, ...readLines(OLD, saidEvent(2, OFFERED, OFFER), webEvent(3, TYPED, 'go project', OLD), webEvent(4, '2026-12-24T16:20:00Z', 'go project except 07', OLD))];
  const pointer = (go: number) => ({ Go: `${OLD} · offer ${id(2)} · go ${id(go)}` });
  it.each([
    ['typed here after a hand over', WITH_GO, [update('2026-12-24T15:58:00Z', { Dispatcher: OLD, Successor: SELF })], STARTS_BOTH],
    ['carried from the session before', theirs, [update('2026-12-24T16:30:00Z', pointer(3))], STARTS_BOTH],
    ['past a newer update that says none, posted before its reads were made', theirs, [update('2026-12-24T16:40:00Z'), update('2026-12-24T16:30:00Z', pointer(3))], STARTS_BOTH],
    ['the newest one typed, whichever update was posted last', theirs, [update('2026-12-24T16:41:00Z', pointer(3)), update('2026-12-24T16:40:00Z', pointer(4))], STARTS_01],
  ])('the go counts: %s', (_, record, updates, starts) => {
    expect(plan(facts({ updates }), record).text).toContain(starts);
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
    expect(p.text).toContain('Proposed, each needing a pick (rank order): PR-01\nRecommended (on the path): PR-01\n');
    expect(p.text).not.toContain('--- offer ---');
    expect(p.lines.at(-1)).toBe('Size: not read, and it holds nothing.');
  });
});

// The next dispatcher knows the go, the pause and the rows taken out from these lines alone.
describe('an update carries the lines this run printed, or is refused', () => {
  const record = [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'skip 07'), typedLine(9, LATER, 'pause')];
  const f = facts({ prs: [merged(901, '01')], launches: [started('01', 's1')], sessions: { s1: 'completed' } });
  const printed = () => updateOf(plan(f, record).text);

  it('as printed it goes out, with a launch made since the facts were read', () => {
    const launched = `${printed()}\n\n* PR-02 · CUL-9002 · session session_02 · branch ${headRef('02')} · 2026-12-24T18:05:00Z · go`;
    expect(checkUpdate(launched, f, record, { clock: '2026-12-24T18:06:00Z' })).toMatchObject({ status: 0, text: 'OK\n' });
  });

  it('with another dispatcher, go, pause or left out row, or a merged row still queued, it does not', () => {
    const changed = printed().replace(/^Dispatcher: .*$/m, `Dispatcher: ${NEXT}`).replace(/^(Go|Paused|Left out): .*$/gm, '$1: none').replace(/^Queued: .*$/m, 'Queued: PR-01');
    expect(checkUpdate(changed, f, record)).toMatchObject({
      status: 1,
      text: [
        'REFUSED:',
        ` - Dispatcher: is not the line plan printed ("Dispatcher: ${SELF}")`,
        ` - Go: is not the line plan printed ("Go: ${GO}")`,
        ` - Paused: is not the line plan printed ("Paused: ${LATER}")`,
        ' - Left out: is not the line plan printed ("Left out: PR-07")',
        ' - Queued: names PR-01, which has merged',
        '',
      ].join('\n'),
    });
  });

  it('with a go nobody proved, it does not', () => {
    const forged = checkUpdate(update(NOON, { Go: GO }).body, facts(), [HELLO]);
    expect(forged).toMatchObject({ status: 1, text: 'REFUSED:\n - Go: is not the line plan printed ("Go: none")\n' });
  });
});

describe('what holds a proven go', () => {
  const held = (over: Facts, record = WITH_GO, run?: Run) => {
    const p = plan(facts(over), record, run);
    expect(p.text).not.toMatch(/Start now, no word needed/);
    return p.text;
  };

  it('main broken, or not read', () => {
    expect(held({ mainRuns: { workflow_runs: [{ status: 'completed', conclusion: 'failure', head_sha: 'abcdef1234', created_at: '2026-12-24T17:30:00Z' }] } })).toMatch(/ Paused: main is broken: its newest finished CI run says failure at abcdef123\n[^]*\nReady under the go, and held by the line above: PR-01, PR-07\n/);
    expect(held({ mainRuns: undefined })).toMatch(/ Not read, so nothing starts yet: main's newest finished CI run/);
  });

  it.each<[string, Facts, string[]]>([
    ['typed here, past an older one the go lifted', { updates: [{ body: pausePost(OFFERED), createdAt: OFFERED }] }, [typedLine(8, LATER, 'pause')]],
    ['posted from another session', { updates: [pausePost(LATER)] }, []],
    // The session that posts it writes the hour itself, and one in Chicago's would come before the go.
    ['posted with the wrong hour in its words', { updates: [{ body: pausePost('2026-12-24T11:30:00Z'), createdAt: LATER }] }, []],
    ['carried on the last run\'s closing lines', { updates: [update('2026-12-24T17:40:00Z', { Go: GO, Paused: LATER })] }, []],
  ])('a pause %s, and the offer comes back with it', (_, over, typed) => {
    const text = held(over, [...WITH_GO, ...typed]);
    expect(text).toContain(`\n Paused: you paused it (${LATER}); "go project" starts it again\n`);
    expect(text).toContain('\nReady under the go, and held by the line above: PR-01, PR-07\n');
    expect(text).toContain('--- offer ---');
    expect(text).toContain(`\n* **Needs you:** paused: you paused it (${LATER}); "go project" starts it again; "go project", to start its rows\n`);
    expect(text).toContain('PR-01 (ready, and paused)');
    expect(closing(text)).toContain(`Paused: ${LATER}`);
  });

  it('a newer go lifts every pause, wherever it was typed and however its time was written', () => {
    const before = '2026-12-24T16:02:00Z';
    const updates = [pausePost('2026-12-24 16:02 UTC'), update('2026-12-24T16:01:00Z', { Paused: before })];
    const p = plan(facts({ updates }), [HELLO, said, typedLine(4, before, 'pause'), typedLine(3, TYPED, 'Go project'), ...reads()]);
    expect(p.text).toContain(STARTS_BOTH);
    expect(closing(p.text)).toContain('Paused: none');
  });

  it('the updates not read: a pause typed in another session shows only there', () => {
    expect(held({ updates: undefined })).toContain("\n Not read, so nothing starts yet: the project's posted updates, where a pause typed in another session shows");
  });

  it('the night, by the machine\'s clock, until a minute that is this project\'s own', () => {
    // 9:55 PM in the facts, 10:05 PM on the machine.
    expect(held({ now: '2026-12-25T03:55:00Z' }, WITH_GO, { clock: '2026-12-25T04:05:00Z' })).toContain('\nReady under the go, held for the night (10 PM to 7 AM): PR-01, PR-07. Arm one check-in for 07:58.\n');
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

  it('two sessions in a row that ended with nothing', () => {
    const f = { launches: [started('01', 's1'), started('07', 's7', { at: '2026-12-24T16:07:00Z' })], sessions: { s1: 'failed' as const, s7: 'completed' as const } };
    expect(held(f)).toContain('\n Paused: two sessions in a row ended with nothing: PR-07 (s7), PR-01 (s1); "go project" starts it again\n');
  });

  it('a weekly meter that runs out early', () => {
    const resets = Date.parse('2026-12-28T18:00:00Z') / 1000; // three days gone, four to go
    const meter = (used: number) => callLines('list_events', { session_id: SELF, kinds: ['rate_limit_event'] }, { data: [meterEvent('2026-12-24T17:50:00Z', used, resets)] });
    expect(held({}, [...WITH_GO, ...meter(0.6)])).toMatch(/ Paused: the weekly usage meter runs out before it resets \(60% used, on pace for 140%\)/);
    const read = plan(facts(), [...WITH_GO, ...meter(0.3)]).text;
    expect(read).toContain(STARTS_BOTH);
    expect(read).not.toContain('\n Note:');
  });
});

describe('a fact nobody read is never "nothing there"', () => {
  const again = 'make step 1\'s reads again, with `now` from `date -u`';
  const open = { number: 910, title: 'Another session\'s work', state: 'open' as const, headRef: 'claude/another', createdAt: TYPED };
  // A row queued with "go <row>" starts with no word either, so these hold with no go too.
  it.each<[string, Facts, string, string]>([
    ['facts over half an hour old', {}, '2026-12-24T18:31:00Z', `anything after ${NOON}, 31 minutes ago by this machine's clock: ${again}`],
    ['facts ahead of the machine\'s clock', {}, '2026-12-24T17:57:00Z', `the facts' time ("${NOON}" against this machine's 2026-12-24T17:57:00Z): ${again}`],
    ['what a launched session is doing', { launches: [started('07', 's7')] }, NOON, 'what these sessions are doing: s7 (Fixture go PR-07) (get_session each, into `sessions`; "gone" when there is none)'],
    ['the files of an open PR', { prs: [open] }, NOON, 'the changed files of #910 (into each open PR\'s `files`), which other rows must stay out of'],
    ['when a pause was typed', { updates: [pausePost('this evening')] }, NOON, `when a posted pause was typed ("${pausePost('this evening')}")`],
  ])('it starts nothing, with a go or with none: %s', (_, over, clock, line) => {
    for (const record of [WITH_GO, [HELLO]]) {
      const p = plan(facts({ ...over, queued: ['01'] }), record, { clock });
      expect(p.text).toContain(`\n Not read, so nothing starts yet: ${line}`);
      expect(p.text).not.toContain('Start now, no word needed');
    }
  });

  it('half an hour is what a run takes, and the clock is the machine\'s unless a test sets it', () => {
    expect(plan(facts(), WITH_GO, { clock: '2026-12-24T18:30:00Z' }).text).toContain(STARTS_BOTH);
    expect(plan(facts({ now: '2020-01-01T18:00:00Z' }), [HELLO], { clock: null }).text).toMatch(/\n Not read, so nothing starts yet: anything after 2020-01-01T18:00:00Z, \d+ minutes ago by this machine's clock: /);
  });

  it.each<[string, Facts, string, string]>([
    ['its issue\'s labels', { issues: { ...issues, 'CUL-9001': issue(1, { labels: undefined }) } }, 'PR-07', "PR-01 — CUL-9001's labels and what blocks it were not read (its `labels` and `blockedBy`, an empty list for none)"],
    ['what blocks its issue', { issues: { ...issues, 'CUL-9001': issue(1, { blockedBy: undefined }) } }, 'PR-07', "PR-01 — CUL-9001's labels and what blocks it were not read (its `labels` and `blockedBy`, an empty list for none)"],
    ['the page of another project that is running a row', { launches: [started('01', 'w1', { project: 'Weight', issue: 'CUL-8001', branch: 'claude/weight-pr01-12241606' })], sessions: { w1: 'working' } }, 'PR-01', "PR-07 — its files may be held by Weight PR-01, and that project's page was not read (add it to `others`)"],
  ])('one row\'s own fact holds that row, by name, and the others go on: %s', (_, over, starts, line) => {
    const p = plan(facts(over), WITH_GO);
    expect(p.text).toContain(`\nStart now, no word needed: ${starts}\n`);
    expect(p.text).toContain(`\nCovered, and yours to put right before they start (then run plan again):\n ${line}\n`);
  });
});

describe('a project with no go', () => {
  const left = update('2026-12-24T16:30:00Z', { 'Left out': 'PR-07' });
  it.each<[string, Facts, string[]]>([
    ['posted from another session', { updates: [pausePost(LATER), left] }, []],
    ['typed here', { updates: [left] }, [typedLine(8, LATER, 'pause')]],
  ])('a pause %s holds the row queued behind it', (_, over, typed) => {
    const p = plan(facts({ ...over, queued: ['01'] }), [HELLO, ...typed]);
    const paused = `you paused it (${LATER}); "go project", or "go <row>" for one, starts it again`;
    expect(p.text).toContain(`\nOne go: none\n Paused: ${paused}. A queued row waits too.\n`);
    expect(p.text).toContain(`\n* **Needs you:** paused: ${paused}; "go project", to start its rows\n`);
    expect(closing(p.text)).toEqual(expect.arrayContaining([`Paused: ${LATER}`, 'Left out: PR-07', 'Queued: PR-01']));
    expect(rowsOffered(offerIn(p.lines))).toEqual(['01', '02', '03', '04', '05']);
  });

  const PICK = ['Recommended (on the path): PR-01', '* **Needs you:** a pick: PR-01'];
  it('the run for one issue prints no kickoff and no offer, so a plain "go" there is that issue\'s', () => {
    const p = plan(facts(), [HELLO], {}, '--row');
    expect(p.status).toBe(0);
    expect(p.lines).toEqual(expect.arrayContaining(PICK));
    expect(p.text).not.toMatch(/offer ---|Forecast:|go project/i);
  });

  it('where no offer can be printed it says why, and asks for a pick, not for a go nobody could read', () => {
    const p = plan(facts({ project: { ...facts().project!, url: undefined } }), [HELLO]);
    expect(p.lines).toEqual(expect.arrayContaining([...PICK, 'No offer: the facts carry no `project.url` (get_project returns it), so a go could not be tied to this project.']));
  });
});

describe('a row taken back stays out until the PM names it', () => {
  it('across a hand over, by the update alone', () => {
    const taken = plan(facts(), [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'skip 07')]).text;
    expect(taken).toContain(`One go: typed ${TYPED} in ${SELF}, covering 6 rows, PR-07 left out\n`);
    expect(taken).toContain(STARTS_01);
    expect(taken).toContain('\nLeft out of the go: PR-07 ("go 07" starts one)\n');
    // Nor does an update posted without its closing lines bring one back.
    const f = facts({ updates: [{ body: '**/dispatch run**\n\nNothing new.', createdAt: '2026-12-24T17:02:00Z' }, { body: updateOf(taken), createdAt: '2026-12-24T17:01:00Z' }] });
    const next = plan(f, [HELLO, ...reads()], { session: NEXT }).text;
    expect(next).toContain(STARTS_01);
    expect(closing(next)).toContain('Left out: PR-07');
    const back = plan(f, [HELLO, ...reads(), typedLine(9, LATER, 'go 07')], { session: NEXT }).text;
    expect(back).toContain(STARTS_BOTH);
    expect(closing(back)).toContain('Left out: none');
  });

  it('in the words the offer taught, typed in the session that took over', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { Successor: NEXT, Go: GO })] }), [HELLO, ...reads(), typedLine(8, LATER, 'go project except 07')], { session: NEXT });
    expect(p.text).toContain(STARTS_01);
    expect(closing(p.text)).toContain('Left out: PR-07');
  });

  it('across a pause: the offer that comes back leaves it out, and so does the go that answers it', () => {
    const first = [HELLO, said, typedLine(3, TYPED, 'Go project except 07'), ...reads(phoneEvent(3, TYPED, 'Go project except 07')), typedLine(4, '2026-12-24T16:20:00Z', 'pause')];
    const offer = offerIn(plan(facts(), first).lines);
    expect(offer).toContain('\nPR-07 stays out, as you asked. "go 07" starts it.\n');
    expect(rowsOffered(offer)).toEqual(['01', '02', '03', '04', '05']);
    const again = readLines(SELF, saidEvent(5, '2026-12-24T16:21:00Z', offer), webEvent(6, '2026-12-24T16:30:00Z', 'go project'));
    const p = plan(facts(), [...first, saidLine(5, '2026-12-24T16:21:00Z', offer), typedLine(6, '2026-12-24T16:30:00Z', 'go project'), ...again]);
    expect(p.text).toContain(`One go: typed 2026-12-24T16:30:00Z in ${SELF}, covering 5 rows, PR-07 left out\n`);
    expect(p.text).toContain(STARTS_01);
    expect(closing(p.text)).toEqual(expect.arrayContaining(['Paused: none', 'Left out: PR-07']));
  });

  it('a message it cannot place holds everything, and goes on as a pause, until the dispatcher says what it means', () => {
    const record = [...WITH_GO, typedLine(8, LATER, 'can we wait with the last one')];
    const p = plan(facts(), record).text;
    expect(p).toContain(`\n Not read, so nothing starts yet: "can we wait with the last one" (${LATER}): it may hold the project back. Say what it means in \`heard\`: {"${id(8)}": "pause"}, "out 10 12" or "nothing"\n`);
    expect(p).toContain('\nReady under the go, and held by the line above: PR-01, PR-07\n');
    expect(closing(p)).toContain(`Paused: ${LATER}`);
    const told = plan(facts({ heard: { [id(8)]: 'out 07' } }), record).text;
    expect(told).toContain(STARTS_01);
    expect(closing(told)).toEqual(expect.arrayContaining(['Paused: none', 'Left out: PR-07']));
  });
});

// A session that handed over is still open, is still woken, and still holds the go.
describe('another session runs the project now', () => {
  const mine = update('2026-12-24T16:30:00Z', { Go: GO });
  const theirs = update('2026-12-24T17:00:00Z', { Dispatcher: NEXT, Teach: 'PR-03', 'Check-in': '2026-12-24T18:31:00Z', Go: GO, 'Left out': 'PR-01, PR-07', Queued: 'PR-01, PR-02' });

  it('nothing starts here and no Board is written; what was typed here is passed on in the other session\'s name', () => {
    const f = facts({ updates: [theirs, mine], prs: [merged(901, '01')] });
    const record = [...WITH_GO, typedLine(8, LATER, 'pause')];
    const p = plan(f, record);
    const lines = [`Dispatcher: ${NEXT}`, 'Teach: PR-03', 'Check-in: 2026-12-24T18:31:00Z', `Go: ${GO}`, `Paused: ${LATER}`, 'Left out: PR-07', 'Queued: PR-02'];
    expect(p.lines).toEqual([
      `/dispatch · ${ALIAS} · facts as of ${NOON} (dry run: nothing is written)`,
      `Moved: ${NEXT} runs this project now (its update of 2026-12-24T17:00:00Z). Start nothing here and write no Board. Pass on what woke you; a go or a pause typed here goes to it by an update ending in the closing lines below. If get_session finds no such session, put it in \`sessions\` as "gone" and run plan again.`,
      `One go: typed ${TYPED} in ${SELF}, covering 6 rows, PR-01, PR-07 left out`,
      '',
      'Closing lines for an update from here:',
      ...lines.map((l) => `  ${l}`),
    ]);
    expect(checkUpdate(updateOf(p.text), f, record)).toMatchObject({ status: 0, text: 'OK\n' });
  });

  it.each<[string, Facts, string[]]>([
    ['the PM types "take over" here', {}, [typedLine(8, LATER, 'Take over')]],
    ['the other session is gone', { sessions: { [NEXT]: 'gone' } }, []],
  ])('it comes back here when %s', (_, over, typed) => {
    const p = plan(facts({ updates: [theirs, mine], ...over }), [...WITH_GO, ...typed]);
    expect(p.text).not.toContain('Moved:');
    expect(p.text).toContain('\nStart now: none\n'); // both ready rows are left out, by the other session's lines
    expect(closing(p.text)).toEqual(expect.arrayContaining([`Dispatcher: ${SELF}`, 'Left out: PR-01, PR-07']));
  });

  it('from the update that hands it over, whatever was typed before that and whatever the session says itself', () => {
    const p = plan(facts({ updates: [update('2026-12-24T16:30:00Z', { Successor: NEXT, Go: GO })] }), [...WITH_GO, typedLine(8, '2026-12-24T16:29:00Z', 'take over'), saidLine(9, LATER, 'Take over is what brings it back here.')]);
    expect(p.lines[1]).toMatch(/^Moved: session_01Successor runs this project now/);
  });
});

describe('what GitHub and the updates say, over the list the dispatcher wrote', () => {
  const line = `* PR-07 · CUL-9007 · session session_07 · branch ${headRef('07')} · 2026-12-24T16:06:00Z · go`;
  const updates = [update('2026-12-24T16:07:00Z', { Go: GO }, line, '* PR-01 · CUL-9001 · waits for a slot')];
  it.each<[string, Facts]>([
    ['left out of the list', { updates }],
    ['listed with no session', { updates, launches: [started('07', undefined)] }],
    ['listed under the project\'s full name', { launches: [started('07', 'session_07', { project: `${ALIAS}: a project for the preflight` })] }],
  ])('a launch %s still holds its row', (_, over) => {
    const p = plan(facts({ sessions: { session_07: 'working' }, ...over }), WITH_GO);
    expect(p.text).toContain(STARTS_01);
    expect(p.text).toContain('\nSlots: 6 − PR-07 (running) = 5\n');
    expect(p.text).toContain('\n PR-07 — running since 2026-12-24T16:06:00Z\n');
    expect(p.text).not.toContain('Two sessions on one row');
  });

  it('two sessions on one row are both named, to the dispatcher and on the Board', () => {
    const again = started('07', 'session_08', { at: '2026-12-24T17:10:00Z', branch: 'claude/fixture-go-pr07-12241710' });
    const p = plan(facts({ launches: [started('07', 'session_07'), again], sessions: { session_07: 'working', session_08: 'working' } }), WITH_GO);
    expect(p.text).toContain('\nTwo sessions on one row (Needs you: which one goes on; close the other):\n PR-07 — session_08 and session_07\n');
    expect(p.text).toContain('\n* **Needs you:** PR-07 (two sessions build it, close one: session_08, session_07)\n');
  });
});

// CUL-1623, and the wait R1 left: only the simulator's run builds native code.
describe('a launched row whose checks are over', () => {
  const run = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion, completed_at: '2026-12-24T17:20:00Z' });
  const f: Facts = {
    prs: [{ number: 907, title: `${ALIAS} PR-07: x`, state: 'open', headRef: headRef('07'), createdAt: TYPED, mergeable: true, files: ['widgets/fixtureF.ts'] }],
    launches: [started('07', 's7')],
    sessions: { s7: 'completed' },
    checkRuns: { 907: [...REQUIRED_CHECKS.map((n) => run(n, 'success')), run(SIM_CHECK, 'cancelled')] },
    headShas: { 907: 'abc' },
  };

  it('a native change no Mac built goes back to its own session, and is never called green', () => {
    expect(plan(facts(f), WITH_GO).text).toContain('\nIdle children: \n PR-07 #907 — stalled: send_message to s7:\n    /dispatch note · PR-07 · #907 at abc: the simulator run its native change waits for ended without a pass at 2026-12-24T17:20:00Z, ');
  });

  it.each<[string, Facts, string]>([
    ['the commit they ran on', { ...f, headShas: undefined }, 'checkRuns without headShas for #907: read both in the same moment\n'],
    ['the wakes', { ...f, wakes: undefined }, 'checkRuns without wakes: list every /dispatch wake received (an empty list if none)\n'],
  ])('the checks given without %s stop the run, out loud', (_, over, err) => {
    expect(plan(facts(over), WITH_GO)).toMatchObject({ status: 2, text: '', err });
  });
});

// The command reads these from the repository it runs in, so each case gets a root of its own:
// this one's origin/main moves, and nothing has been rolled back on it.
describe('what it reads from the repository, never from the facts', () => {
  const LEDGER = 'scripts/steward/rollbacks.json';
  const KEYS = ['lib/appConfig.ts', 'supabase/functions/_shared/engineFlags.ts'];
  const UNDONE = JSON.stringify({ rollbacks: [{ pr: 901, why: 'it broke the build' }] });
  function checkout(files: string[], { main, tree }: { main?: string; tree?: string }): string {
    const root = fs.mkdtempSync(path.join(dir, 'root-'));
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    for (const rel of files) put(rel, fs.readFileSync(path.join(REPO, rel), 'utf8'));
    if (tree !== undefined) put(LEDGER, tree);
    const who = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
    const env = { NODE_ENV: 'test' as const, PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...who };
    const git = (args: string[], input = '') => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', input }).trim();
    git(['init', '--quiet']);
    if (main !== undefined) {
      git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], main)},${LEDGER}`]);
      git(['update-ref', 'refs/remotes/origin/main', git(['commit-tree', git(['write-tree']), '-m', 'the ledger'])]);
    }
    return root;
  }

  it.each([
    ['main\'s own copy, where the checkout is older', { main: UNDONE, tree: '{ "rollbacks": [] }' }],
    ['the checkout\'s, where main\'s is not the ledger', { main: '[]', tree: UNDONE }],
  ])('a merge that was undone frees no row, and its own needs a word: %s', (_, ledger) => {
    const p = plan(facts({ prs: [merged(901, '01')], launches: [started('01', 's1')], sessions: { s1: 'completed' }, rollbacks: [] }), WITH_GO, { cwd: checkout(KEYS, ledger) });
    expect(p.text).toContain('\nStart now, no word needed: PR-07\n');
    expect(p.text).toContain('\n PR-02 — after PR-01, not merged\n');
    expect(p.text).toContain('\n    Needs a word: #901 was rolled back (it broke the build).\n');
  });

  it.each([
    ['what was undone on main', KEYS, {}, 'could not read scripts/steward/rollbacks.json, which says what was undone on main\n'],
    ['which flags take an allowlist', KEYS.slice(0, 1), { tree: UNDONE }, 'could not read ALLOWLIST_FLAG_KEYS and ENGINE_KEYS from the code\n'],
  ])('one it cannot read stops the run, out loud: %s', (_, files, ledger, err) => {
    expect(plan(facts(), WITH_GO, { cwd: checkout(files, ledger) })).toMatchObject({ status: 2, text: '', err });
  });
});

// R2, "Done when": a dispatcher past 150K launches a row the PM named and starts no
// replacement first, and one that has just been shortened launches the next row correctly.
describe('the size of the session never stops a launch', () => {
  const sized = (tokens: number) => saidLine(9, '2026-12-24T17:59:00Z', 'Reading.', { message: { role: 'assistant', content: [{ type: 'text', text: 'Reading.' }], usage: { cache_read_input_tokens: tokens } } });

  it('at 160K it starts the row and says nothing of a hand off', () => {
    const p = plan(facts(), [...WITH_GO, sized(160_000)]);
    expect(p.status).toBe(0);
    expect(p.text).toContain(STARTS_BOTH);
    expect(p.text).not.toMatch(/Hand over|REFUSED|Successor/);
  });

  it('past 400K it starts the row first and hands over last, with every line the next one needs', () => {
    const triggers = [{ prompt: `/dispatch wake · ${ALIAS} · check-in`, nextRunAt: '2026-12-24T19:00:00Z' }];
    const p = plan(facts({ triggers }), [...WITH_GO, typedLine(8, '2026-12-24T17:00:00Z', 'skip 07'), sized(587_000)]);
    expect(p.status).toBe(0);
    const at = (s: string) => p.text.indexOf(s);
    expect(at('Start now, no word needed: PR-01')).toBeGreaterThan(-1);
    expect(at('Hand over after this run: this session holds 587000 tokens')).toBeGreaterThan(at('Board ('));
    expect(p.text).toContain(`       Dispatcher: ${SELF}\n       Successor: <the new session id>\n       Teach: none\n       Check-in: 2026-12-24T19:00:00Z\n       Go: ${GO}\n       Paused: none\n       Left out: PR-07\n       Queued: none\n`);
    expect(p.lines.at(-1)).toMatch(/^ {2}4\. Stop\./);
  });

  it('just shortened, it still holds the go and starts the next row', () => {
    const cut = JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: id(20), timestamp: '2026-12-24T17:58:00Z', compactMetadata: { preTokens: 368_000, postTokens: 52_000 } });
    const summary = JSON.stringify({ type: 'user', uuid: id(21), timestamp: '2026-12-24T17:58:01Z', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued. The PM typed "stop".' } });
    const f = facts({ prs: [merged(901, '01'), merged(907, '07')], launches: [started('01', 's1'), started('07', 's7')], sessions: { s1: 'completed', s7: 'completed' } });
    const p = plan(f, [...WITH_GO, cut, summary]);
    expect(p.text).toContain('Start now, no word needed: PR-02, PR-03, PR-04');
    expect(p.text).not.toMatch(/Hand over|^ Paused:/m);
  });

  it('the progress update is written at any size', () => {
    const p = cli((_, file) => ['progress', file], facts(), [...WITH_GO, sized(707_000)]);
    expect(p.status).toBe(0);
    expect(p.text).toMatch(/^Progress: 0 of 7 merged/);
    expect(p.text).toContain('Next: ready now: PR-01, PR-07');
  });
});

describe('the commands beside plan, and how each one ends', () => {
  it('a Board is checked before it is written: 0 as printed, 1 when it would lie', () => {
    const from = kickoff.lines.indexOf('## Board');
    const board = kickoff.lines.slice(from, kickoff.lines.findIndex((l) => l.startsWith('* **Waves done:**')) + 1).join('\n');
    const check = (text: string) => cli((put, file) => ['check-board', put('board.md', text), file], facts(), [HELLO]);
    expect(check(board)).toMatchObject({ status: 0, text: 'OK\n' });
    expect(check(board.replace('## Board', '## The board'))).toMatchObject({ status: 1, text: 'REFUSED:\n - the first line is not "## Board"\n' });
  });

  it.each<[string, (file: string) => string[], RegExp]>([
    ['a command it does not know', (file) => ['launch', file], /^usage: cli\.ts plan <facts\.json> \[--row\]/],
    ['a plan with no facts', () => ['plan'], /^usage: cli\.ts plan <facts\.json> \[--row\]/],
    ['a readout with no `run` in the facts', (file) => ['readout', file], /^readout needs `run` in the facts file\n$/],
  ])('%s ends with 2 and says why, with nothing printed to act on', (_, args, err) => {
    expect(cli((__, file) => args(file), facts(), null)).toMatchObject({ status: 2, text: '', err: expect.stringMatching(err) });
  });
});
