// facts.ts is the one door for what the dispatcher read (CUL-3367). Every fact of facts.json has
// its line in the table below. Written right, it changes what happens. Written wrong, it is read
// as what it plainly means, or it is named and nothing starts. It is never "nothing there", which
// is the answer that starts a row a second time.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkFacts, everyLaunch, nameKey, type Facts } from './facts.ts';
import { pausesOf, startsNow, type Go } from './go.ts';
import { planDispatch } from './plan.ts';
import type { Created } from './record.ts';
import { runPosts } from './status.ts';

const NOW = '2026-10-05T21:10:19Z';
const AT = '2026-10-05T20:30:00Z'; // after the go
const BEFORE = '2026-10-05T19:00:00Z';
const S = 'session_01Child';
const S2 = 'session_01Second';

const page = (name: string, rows: [string, string][]) => ({
  name,
  description: [
    '| PR | Issue(s) | What it is | After | Lane |',
    '| -- | -- | -- | -- | -- |',
    ...rows.map(([id, issue]) => `| ${id} | ${issue} | Row ${id} | — | A |`),
    '',
    ...rows.flatMap(([id]) => [`**PR-${id}:** Done when: it prints. Verify with: the suite.${id === '01' ? ' Hotspot: `scripts/shared.ts`.' : ''}`, '']),
    `Done means (rows): ${rows.map(([id]) => id).join(', ')}`,
  ].join('\n'),
});
const TINY = page('Tiny: a test page', [['01', 'CUL-1'], ['03', 'CUL-3'], ['04', 'CUL-4']]);
const LANTERN = page('Lantern: another page', [['08', 'CUL-70']]);
const NAMES = new Map(['Tiny', TINY.name].map((n) => [nameKey(n), 'Tiny']));
const GO: Go = { session: 'session_01Dispatcher', offer: 'o', go: 'g', at: '2026-10-05T20:00:00Z', listedAt: '2026-10-05T19:55:00Z', rows: ['01', '03', '04'].map((row) => ({ row, what: `Row ${row}` })) };

const todo = (over: object = {}) => ({ state: 'Todo', labels: [], blockedBy: [], ...over });
const issues = (...first: unknown[]) => ({ 'CUL-1': first.length ? first[0] : todo(), 'CUL-3': todo(), 'CUL-4': todo() });
const BASE = {
  now: NOW, project: TINY, prs: [], issues: issues(), claims: [], sessions: {}, launches: [], mainMigrations: [], updates: [], updatesSince: 'all', wakes: [],
  mainRuns: [{ status: 'completed', conclusion: 'success', created_at: AT }], needsAction: { [S]: null, [S2]: null },
};

// The command's own steps, in its order (cli.ts): what it says was not read, what starts, and
// what a reader sees of the rest.
function outcome(over: Record<string, unknown> = {}, created: Created[] = []) {
  const { facts, unread } = checkFacts({ ...BASE, ...over } as unknown as Facts, NOW);
  const others = facts.others ?? [];
  const names = new Map([...NAMES, ...(others.length ? [[nameKey('Lantern'), 'Lantern'] as const] : [])]);
  const all = everyLaunch({ given: facts.launches, posts: runPosts(facts.posts), created, project: { name: TINY.name, alias: 'Tiny', slugs: ['tiny', 'tiny-a-test-page'] }, names, issues: ['CUL-1', 'CUL-3', 'CUL-4'], claims: facts.claims, prs: facts.prs, now: NOW });
  const plan = planDispatch({ ...facts, launches: all.launches, go: GO });
  const state = { go: GO, since: GO.at, pausedAt: undefined, holds: [], picks: new Map<string, string>() };
  const pauses = pausesOf({ ...facts, launches: all.launches, state, plan: { ...plan, unread: [...unread, ...all.unread, ...plan.unread] } });
  return {
    read: pauses.read,
    starts: startsNow({ launch: plan.launch, state, pauses, now: NOW }).now,
    held: plan.goHeld,
    running: plan.verdicts.filter((v) => v.state.kind === 'running').map((v) => v.row),
    launches: all.launches,
    seen: {
      rows: plan.verdicts.map((v) => [v.row, v.state.kind, ...v.reasons]), held: plan.goHeld, stop: pauses.stop,
      slots: plan.slots, limits: plan.subLimits, next: plan.nextMigration, picked: facts.picked, heard: facts.heard,
    },
  };
}

// ---- the table ------------------------------------------------------------------------------

type Way = [how: string, value: unknown];
type Named = [how: string, value: unknown, line: string];
// `right`: the fact as the planner takes it. `same`: other ways to write that, read alike.
// `named`: ways nobody can read, and the line that says so. `own`: ways that hold row 01 alone.
type Entry = { it: string; right: unknown; beside?: Record<string, unknown>; same?: Way[]; named?: Named[]; own?: Named[] };

const notList = (line: string): Named[] => [['left out', undefined, line], ['null', null, line], ['an object', { items: [] }, line], ['a word', 'none', line]];
// What a person or a tool may write for a time, and nobody can place.
const TIMES: [string, unknown, string][] = [
  ['no time', undefined, 'no time'],
  ['a word for its time', 'today', 'no time'],
  ['a clock with no day', '20:30Z', 'no time'],
  ['a local time', '10/5 3:30 PM CT', 'no time'],
  ['a time with no zone', '2026-10-05T20:30:00', 'no time'],
  ['an hour no day has', '2026-10-05T24:30:00Z', 'no time'],
  ['a day no month has', '2026-02-30T20:30:00Z', 'no time'],
  ['a number for its time', 1791232200, 'no time'],
  ["tomorrow's time", '2026-10-06T20:30:00Z', `ahead of this machine's clock, ${NOW}`],
];
const badTimes = (of: string, at: (t: unknown) => unknown): Named[] => TIMES.map(([how, t, is]) => [how, at(t), `${of} ("${t}" is ${is})`]);
// A key's value in one list entry, with one part of it changed.
const one = <T extends object>(right: T) => (over: object = {}) => [{ ...right, ...over }];

const pr = one({ number: 501, title: 'Tiny PR-01: the reader', state: 'open', headRef: 'claude/tiny-pr01-1', createdAt: AT, files: [] as string[] });
const claim = one({ issue: 'CUL-1', branch: 'claude/x-1', at: AT });
const launch = one({ project: 'Tiny', row: '01', issue: 'CUL-1', session: S, branch: 'claude/tiny-pr01-1', at: AT });
const wake = one({ session: S, kind: 'stopped', at: NOW });
const update = one({ body: `**/dispatch run** · Tiny\n\nPR-01 · CUL-1 · session ${S} · branch claude/tiny-pr01-1 · ${AT} · go`, createdAt: AT });
const cse = S.replace('session_', 'cse_'); // the same session, as a stored event names it

const doing = `what these sessions are doing: ${S} (Tiny PR-01) (get_session each, into \`sessions\`; "gone" when there is none)`;
const prLine = (state: string, n = '501') => `pull request #${n}: its number, title, head branch and state ("${state}"; open, merged or closed)`;
const filesOf = "the changed files of #501 (into each open PR's `files`), which other rows must stay out of";
const updateLine = (is: string) => `an update as \`{ body, createdAt }\`, its time as Linear gives it ("${is}")`;
const again = "make step 1's reads again, with `now` from `date -u`";
const unasked = "CUL-1's labels and what blocks it were not read (its `labels` and `blockedBy`, an empty list for none)";
const stopped = `whether these sessions stopped with a question before they ended: ${S} (PR-01) (the \`wakes\` fact, an empty list if none sent one)`;

// A word in place of its ways says who reads the fact, and why no row starts or waits over it here.
const TABLE: Record<keyof Facts, Entry[] | string> = {
  now: [
    {
      it: 'when the facts were read', right: '2026-10-05T20:55:00Z',
      same: [['no seconds', '2026-10-05T20:55Z'], ['parts of a second', '2026-10-05T20:55:00.123Z'], ['a zero offset', '2026-10-05T20:55:00+00:00'], ['a minute ahead', '2026-10-05T21:11:00Z']],
      named: [
        ...TIMES.slice(0, -1).map(([how, t]): Named => [how, t, `when the facts were read (\`now\` is "${t}"): ${again}`]),
        ['40 minutes ago', '2026-10-05T20:30:00Z', `anything after 2026-10-05T20:30:00Z, 40 minutes ago by this machine's clock: ${again}`],
        ['ten minutes ahead', '2026-10-05T21:20:19Z', `the facts' time, 2026-10-05T21:20:19Z, is ahead of this machine's (${NOW}): ${again}`],
      ],
    },
  ],
  prs: [
    {
      it: 'an open pull request', right: pr(),
      same: [['its state in capitals', pr({ state: 'OPEN' })], ["GitHub's name for its time", pr({ createdAt: undefined, created_at: AT, updated_at: AT })], ['draft: "false"', pr({ draft: 'false' })]],
      named: [
        ...notList('every open pull request, and the closed ones, merged or not (the `prs` fact, an empty list if there are none)'),
        ['an empty entry', [null], 'every open pull request, and the closed ones, merged or not: one is given as "null"'],
        ...['draft', 'ready', '', undefined].map((state): Named => [`the state ${JSON.stringify(state)}`, pr({ state }), prLine(String(state))]),
        ['its number as text', pr({ number: '501' }), prLine('open')],
        ['no number', pr({ number: undefined }), prLine('open', '?')],
        ['no title', pr({ title: undefined }), prLine('open')],
        ['no head branch', pr({ headRef: undefined }), prLine('open')],
        ...badTimes('when #501 was opened', (createdAt) => pr({ createdAt })),
        // Either of these may be left out.
        ...(['updatedAt', 'lastCommitAt'] as const).flatMap((k) => badTimes(`#501's ${k}`, (t) => pr({ [k]: t })).slice(1).map(([how, v, line]): Named => [`${how} (its ${k})`, v, line])),
      ],
    },
    {
      it: 'the files an open pull request changed', right: pr({ title: 'Something else', headRef: 'claude/y-1', files: ['scripts/shared.ts'] }),
      same: [
        ["GitHub's list of files", pr({ title: 'Something else', headRef: 'claude/y-1', files: [{ filename: 'scripts/shared.ts', status: 'modified' }] })],
        // A file that was moved is a change to the place it left as well.
        ['one that moved it away', pr({ title: 'Something else', headRef: 'claude/y-1', files: [{ filename: 'lib/shared.ts', previous_filename: 'scripts/shared.ts', status: 'renamed' }] })],
        ['and one that moved it there', pr({ title: 'Something else', headRef: 'claude/y-1', files: [{ filename: 'scripts/shared.ts', previous_filename: 'lib/shared.ts', status: 'renamed' }] })],
      ],
      named: ([['left out', undefined], ['null', null], ['one path as text', 'scripts/shared.ts'], ['a count', 1], ['an empty entry', [null]]] as Way[]).map(([how, files]): Named => [how, pr({ title: 'Something else', headRef: 'claude/y-1', files }), filesOf]),
    },
    {
      it: 'a merged pull request', right: pr({ state: 'merged', mergedAt: AT }),
      same: [
        ['its state in capitals', pr({ state: 'MERGED', mergedAt: AT })],
        ['closed, with the time it merged', pr({ state: 'closed', mergedAt: AT })],
        ["closed, with GitHub's name for that time", pr({ state: 'closed', merged_at: AT })],
        ['closed, and merged: true', pr({ state: 'closed', merged: true })],
        ['closed, and merged: "true"', pr({ state: 'Closed', merged: 'true' })],
      ],
      named: badTimes("#501's mergedAt", (mergedAt) => pr({ state: 'merged', mergedAt })).slice(1),
    },
    {
      it: 'one from before the go that was closed after it', right: pr({ createdAt: BEFORE, state: 'closed', closedAt: AT }),
      same: [["GitHub's empty merge time", pr({ createdAt: BEFORE, state: 'CLOSED', closedAt: AT, merged_at: null, merged: false })], ["GitHub's name for the time it was closed", pr({ createdAt: BEFORE, state: 'closed', closed_at: AT })]],
      named: badTimes("#501's closedAt", (closedAt) => pr({ state: 'closed', closedAt })).slice(1),
    },
  ],
  issues: [
    {
      it: 'an issue that waits for the PM', right: issues(todo({ labels: ['Waiting on PM'] })),
      same: [
        ['the label in small letters', issues(todo({ labels: ['waiting on pm'] }))],
        ['its id in small letters', { ...issues(), 'CUL-1': undefined, 'cul-1': todo({ labels: ['Waiting on PM'] }) }],
        ["Linear's type for its state", issues(todo({ state: 'unstarted', labels: ['Waiting on PM'] }))],
      ],
      named: [...notList("every row's issue (the `issues` fact)").filter(([how]) => how !== 'an object'), ['a list', [{ id: 'CUL-1', ...todo() }], "every row's issue (the `issues` fact)"]],
      own: [
        ...([['left out', undefined], ['null', null], ['a word', 'Todo'], ['no state', { labels: [], blockedBy: [] }], ['a state nobody knows', todo({ state: 'On the bench' })], ['its state as an object', todo({ state: { name: 'Todo' } })]] as Way[]).map(([how, f]): Named => [how, issues(f), 'CUL-1 was not read']),
        ...([
          ['no labels', { labels: undefined }], ['one label as text', { labels: 'Waiting on PM' }], ["Linear's label objects", { labels: [{ name: 'Waiting on PM' }] }],
          ['no blockers', { blockedBy: undefined }], ['blockers as bare ids', { blockedBy: ['CUL-7'] }], ['a blocker that may be open', { blockedBy: [{ id: 'CUL-7' }] }], ['open: "true"', { blockedBy: [{ id: 'CUL-7', open: 'true' }] }],
        ] as [string, object][]).map(([how, over]): Named => [how, issues(todo(over)), unasked]),
      ],
    },
    { it: 'an issue that is done', right: issues(todo({ state: 'Done' })), same: [['in small letters', issues(todo({ state: 'done' }))], ["Linear's type for it", issues(todo({ state: 'completed' }))]] },
    { it: 'an issue that was canceled', right: issues(todo({ state: 'Canceled' })), same: [['spelled the other way', issues(todo({ state: 'cancelled' }))]] },
    {
      it: "a part of a row's issue, which is claimed", beside: { claims: claim({ issue: 'CUL-90' }) }, right: { ...issues(), 'CUL-90': todo({ parentId: 'CUL-1' }) },
      same: [['its parent in small letters', { ...issues(), 'CUL-90': todo({ parentId: 'cul-1' }) }]],
      named: [
        ['its parent as an object', { ...issues(), 'CUL-90': todo({ parentId: { id: 'CUL-1' } }) }, 'which issue CUL-90 is part of (its `parentId` is "[object Object]", no issue id)'],
        ["Linear's inner id for its parent", { ...issues(), 'CUL-90': todo({ parentId: '0b1c2d3e' }) }, 'which issue CUL-90 is part of (its `parentId` is "0b1c2d3e", no issue id)'],
      ],
    },
  ],
  claims: [
    {
      it: "a claim on a row's issue", right: claim(),
      same: [['the id in small letters', claim({ issue: 'cul-1' })], ['released: false', claim({ released: false })], ['released: "false"', claim({ released: 'false' })], ['released: null', claim({ released: null })]],
      named: [
        ...notList("the newest claim on every row's issue (the `claims` fact, an empty list if there are none)"),
        ['an empty entry', [null], 'the newest claim on every row\'s issue: one is given as "null"'],
        ['no issue', claim({ issue: undefined }), 'which issue is claimed on claude/x-1 ("undefined" is no issue id)'],
        ['a row for its issue', claim({ issue: 'PR-01' }), 'which issue is claimed on claude/x-1 ("PR-01" is no issue id)'],
        ['no branch', claim({ branch: undefined }), 'which branch CUL-1 is claimed on (its `branch`; a claim that names none is no claim, so leave it out)'],
        ...badTimes('when CUL-1 was claimed', (at) => claim({ at })),
      ],
    },
    { it: 'an old claim whose session works', beside: { sessions: { [S]: 'working' } }, right: claim({ at: '2026-10-03T20:30:00Z', session: S }), same: [["the session's other name", claim({ at: '2026-10-03T20:30:00Z', session: cse })]] },
  ],
  sessions: [
    {
      it: 'a session that works', beside: { launches: launch() }, right: { [S]: 'working' },
      same: [['in capitals', { [S]: 'WORKING' }], ["the session's other name", { [cse]: 'working' }]],
      named: [
        ...([['left out', undefined], ['null', null], ['a list', [{ id: S, status: 'working' }]], ['a word', 'working'], ['its row for its name', { 'PR-01': 'working' }]] as Way[]).map(([how, v]): Named => [how, v, doing]),
        ...['running', 'idle', 'active', 'requires_action', '', null, { status: 'working' }].map((is): Named => [`the word ${JSON.stringify(is)}`, { [S]: is }, doing]),
      ],
    },
    { it: 'a session that waits for the PM', beside: { launches: launch() }, right: { [S]: 'review_ready' }, same: [['as two words', { [S]: 'Review ready' }], ['with a dash', { [S]: 'review-ready' }]] },
    { it: 'a session that is over', beside: { launches: launch() }, right: { [S]: 'gone' }, same: [['archived', { [S]: 'archived' }]] },
  ],
  launches: [
    {
      it: 'a row that was started', beside: { sessions: { [S]: 'working' } }, right: launch(),
      same: [
        ...(['1', 1, 'PR-01', 'pr-01', 'CUL-1', 'cul-1', 'adhoc', undefined] as unknown[]).map((row): Way => [`the row ${JSON.stringify(row)}`, launch({ row })]),
        ['its issue alone, in small letters', launch({ row: undefined, issue: 'cul-1' })],
        ['no issue', launch({ issue: undefined })],
        ["the session's other name", launch({ session: cse })],
        // By its project's name alone, then by its branch alone.
        ...['tiny', ' TINY ', 'Tiny: a test page'].map((project): Way => [`the project ${JSON.stringify(project)}`, launch({ project, issue: undefined, branch: 'claude/x-1' })]),
        ...['Tiny - a test page', undefined].map((project): Way => [`the project ${JSON.stringify(project)}, on this one's branch`, launch({ project, issue: undefined })]),
      ],
      named: [
        ...notList("every project's launch lines (the `launches` fact, an empty list if there are none)"),
        ['an empty entry', [null], 'every project\'s launch lines: one is given as "null"'],
        ['neither row nor issue', launch({ row: undefined, issue: undefined }), `which row ${S} was started for (its \`row\` is "undefined")`],
        ['two rows as a list', launch({ row: '01, 03' }), `which row ${S} was started for (its \`row\` is "01, 03")`],
        ['a project nobody knows', launch({ project: 'Tiny - a test page', issue: undefined, branch: 'claude/x-1' }), 'the page of each project with work in flight here: Tiny - a test page PR-01 (add it to `others`)'],
        ...badTimes(`when ${S} was started`, (at) => launch({ at })),
      ],
    },
    { it: 'two rows started as one', beside: { sessions: { [S]: 'working' } }, right: launch({ row: '03 + 04', issue: 'CUL-3', branch: 'claude/tiny-pr03-1' }), same: ['PR-03 + PR-04', '3+4'].map((row): Way => [row, launch({ row, issue: 'CUL-3', branch: 'claude/tiny-pr03-1' })]) },
  ],
  wakes: [
    {
      it: 'a session that stopped to ask', beside: { launches: launch(), sessions: { [S]: 'completed' } }, right: wake(),
      same: [['in capitals', wake({ kind: 'STOPPED' })], ["the session's other name", wake({ session: cse })]],
      named: [
        ...notList(stopped),
        ['an empty entry', [null], 'what the sessions reported: one is given as "null"'],
        ...['waiting', 'asked', undefined].map((kind): Named => [`the word ${kind}`, wake({ kind }), `what ${S} reported (its \`kind\` is "${kind}"; stopped, merged or done)`]),
        ['no session', wake({ session: undefined }), `which session reported "stopped" at ${NOW} (its \`session\`, in \`wakes\`)`],
        ...badTimes(`when ${S} reported`, (at) => wake({ at })),
      ],
    },
  ],
  updates: [
    {
      it: 'an update that lists a start', beside: { sessions: { [S]: 'working' } }, right: update(),
      same: [['parts of a second in its time', update({ createdAt: '2026-10-05T20:30:00.456Z' })]],
      named: [
        ...notList("the project's posted updates, where a pause typed in another session shows (the `updates` fact, an empty list if there are none)"),
        ['an empty entry', [null], updateLine('null')],
        ['no body', update({ body: undefined }), updateLine('[object Object]')],
        ["another tool's name for its time", update({ createdAt: undefined, created_at: AT }), updateLine('undefined')],
        ...TIMES.map(([how, t]): Named => [how, update({ createdAt: t }), updateLine(String(t))]),
      ],
    },
  ],
  mainMigrations: [
    {
      it: 'the migrations on main', right: ['supabase/migrations/201_a.sql'], same: [['bare names', ['201_a.sql']]],
      named: [...notList("main's migration files (the `mainMigrations` fact, an empty list if there are none)"), ['objects', [{ name: '201_a.sql' }], 'main\'s migration files: one is given as "[object Object]"']],
    },
  ],
  // Left out, it only parks more: cli.ts says so under Slots.
  appliedMigrations: [
    {
      it: 'the migrations in production', beside: { prs: pr({ files: ['supabase/migrations/200_a.sql'] }), launches: launch(), sessions: { [S]: 'gone' } }, right: ['a'],
      named: ([['one as text', 'a'], ['objects', [{ name: 'a' }]]] as Way[]).map(([how, v]): Named => [how, v, 'which migrations are in production (the `appliedMigrations` fact, a list of names)']),
    },
  ],
  cap: [{ it: 'how many rows may run at once', right: 1, same: [['as text', '1']], named: ['one', 1.5, -1, '', true].map((v): Named => [`the word ${JSON.stringify(v)}`, v, `how many rows may run at once (\`cap\` is "${v}", no whole number)`]) }],
  picked: [
    {
      it: 'a row the PM picked', right: { '01': AT }, same: ['1', 'PR-01', 'pr-01'].map((v): Way => [JSON.stringify(v), { [v]: AT }]),
      named: [
        ...['seven', '', '01, 03', 'all'].map((v): Named => [`the word ${JSON.stringify(v)}`, { [v]: AT }, `which row the PM picked (\`picked\` says "${v}")`]),
        ...([['a list of rows', ['01']], ['a word', '01'], ['a number', 1]] as Way[]).map(([how, v]): Named => [how, v, 'which rows the PM picked: `picked` is an object, each row to the time it was typed']),
        ...badTimes('when the PM named 01, in `picked`', (at) => ({ '01': at })),
      ],
    },
    { it: 'an issue the PM picked', right: { 'CUL-247': AT }, same: [['in small letters', { 'cul-247': AT }]] },
  ],
  heard: [
    {
      it: "what a message of the PM's meant", right: { m1: 'skip 01' },
      named: ([['a word', 'skip 01'], ['a list', ['skip 01']], ['null', null], ['its words as a list', { m1: ['skip 01'] }]] as Way[]).map(([how, v]): Named => [how, v, "what the PM's messages mean: `heard` is an object, a message's id to words this reads"]),
    },
  ],
  mainRuns: [
    {
      it: "main's build is red", right: [{ status: 'completed', conclusion: 'failure', head_sha: 'abc123', created_at: AT }],
      same: [["GitHub's own answer", { total_count: 1, workflow_runs: [{ status: 'completed', conclusion: 'failure', head_sha: 'abc123', created_at: AT }] }]],
      named: ([['left out', undefined], ['null', null], ['a word', 'green'], ['an object', { runs: [] }], ['an empty entry', [null]]] as Way[]).map(([how, v]): Named => [how, v, "main's newest finished CI run (the `mainRuns` fact)"]),
    },
  ],
  needsAction: [
    {
      it: 'a session that sits on a prompt', beside: { launches: launch(), sessions: { [S]: 'blocked' } }, right: { [S]: 'Approve or deny Bash' },
      same: [["the session's other name", { [cse]: 'Approve or deny Bash' }]],
      named: ([['left out', undefined], ['null', null], ['nothing for it', {}]] as Way[]).map(([how, v]): Named => [how, v, `whether these sessions sit on a prompt: ${S} (get_session, into \`needsAction\`)`]),
    },
  ],
  project: 'cli.ts reads the page itself, and stops without one',
  others: 'cli.ts reads their pages, and plan.ts asks for one that has work here',
  pmQueue: 'a count the brief prints, or says it does not have',
  findings: 'the sort, which says when it did not run',
  appConfig: 'the sort',
  goLives: 'the sort',
  ownAccounts: 'the sort, where one nobody can read leaves the code live',
  roots: 'the sort',
  rowOutputs: 'the sort',
  classRulings: 'the sort',
  lastRun: 'the sort',
  index: 'a link the Board prints',
  run: 'the readout after a run',
  unblock: 'a line the Board prints',
  teach: 'a line the update prints',
  titles: "a session's name in a line",
  dispatcher: 'this session, where the machine does not say',
  // Their own tests are below: they come in more shapes than one, and hold no start.
  updatesSince: [],
  branches: [],
  triggers: [],
  checkRuns: [],
  notes: [],
  headShas: 'the check for stalled sessions',
};

const entries = (Object.entries(TABLE) as [keyof Facts, Entry[] | string][]).flatMap(([fact, ways]) => (typeof ways === 'string' ? [] : ways.map((e) => ({ fact, ...e }))));
const each = (kind: 'same' | 'named' | 'own') => entries.flatMap((e) => (e[kind] ?? []).map(([how, value, line]: Way | Named) => [e.fact, e.it, how, value, e, line] as [keyof Facts, string, string, unknown, (typeof entries)[number], string]));

describe('every fact the dispatcher writes down', () => {
  // The type check knows this too, but jest does not run it: a new fact gets its line above.
  it('has its line in the table', () => {
    const source = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');
    const fields = (file: string, from: RegExp) => [...source(file).split(from)[1].split('\n};')[0].matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
    const left = /^export type Facts = Omit<PlanInput, ([^>]+)>/m.exec(source('facts.ts'))![1];
    const planned = fields('plan.ts', /^export type PlanInput = \{/m).filter((k) => !left.includes(`'${k}'`));
    expect(Object.keys(TABLE).sort()).toEqual([...new Set([...planned, ...fields('facts.ts', /^export type Facts = [^{]*\{/m)])].sort());
  });

  it('with nothing in the way, every row starts', () => {
    expect(outcome()).toMatchObject({ read: [], starts: ['01', '03', '04'] });
  });

  it.each(entries.map((e) => [e.fact, e.it, e] as const))('`%s`, written right, is heard: %s', (fact, _it, e) => {
    const right = outcome({ ...e.beside, [fact]: e.right });
    expect(right.read).toEqual([]);
    // It says something: what follows is not what follows without it. (A good time changes nothing.)
    if (fact !== 'now') expect(right.seen).not.toEqual(outcome(e.beside).seen);
  });

  it.each(each('same'))('`%s` means the same (%s) with %s', (fact, _it, _how, value, e) => {
    const told = (x: unknown) => (({ read, starts, seen }) => ({ read, starts, seen }))(outcome({ ...e.beside, [fact]: x }));
    expect(told(value)).toEqual(told(e.right));
  });

  it.each(each('named'))('`%s` (%s) with %s is named, and nothing starts', (fact, _it, _how, value, e, line) => {
    expect(outcome({ ...e.beside, [fact]: value })).toMatchObject({ read: [line], starts: [] });
  });

  it.each(each('own'))('`%s` (%s) with %s holds its own row, by name', (fact, _it, _how, value, e, why) => {
    expect(outcome({ ...e.beside, [fact]: value })).toMatchObject({ read: [], starts: ['03', '04'], held: [{ row: '01', by: 'dispatch', why }] });
  });

  it.each((Object.entries(TABLE) as [keyof Facts, unknown][]).filter(([, w]) => typeof w === 'string'))('`%s` is handed on as it was given: it is for %s', (fact) => {
    const value = { anything: true };
    const { facts, unread } = checkFacts({ ...BASE, [fact]: value } as unknown as Facts, NOW);
    expect([(facts as Record<string, unknown>)[fact], unread]).toEqual([value, []]);
  });

  it.each([[true, 'claude/x-1'], ['true', 'claude/x-1'], [true, undefined]])('a claim released (%j) on the branch %s holds nothing, and nobody is asked about it', (released, branch) => {
    expect(outcome({ claims: claim({ released, branch }) })).toMatchObject({ read: [], starts: ['01', '03', '04'] });
  });

  // The label that says owners are hurt today: lost, no alarm knows of it.
  it('a label the script knows is put in its own letters, and any other is left alone', () => {
    const { facts } = checkFacts({ ...BASE, issues: issues(todo({ labels: ['live harm', 'WAITING ON PM', 'Area: home'] })) } as unknown as Facts, NOW);
    expect(facts.issues['CUL-1'].labels).toEqual(['Live harm', 'Waiting on PM', 'Area: home']);
  });

  it("the project's updates come newest first, and one that is none of dispatch's needs no time", () => {
    const post = (n: number, createdAt?: string) => ({ body: `**/dispatch run** · Tiny ${n}`, createdAt });
    const { facts, unread } = checkFacts({ ...BASE, updates: [post(1, '2026-10-04T09:00:00Z'), post(2, AT), post(3, '2026-10-05T01:00:00Z'), post(4, '2026-10-05T01:00:00.456Z'), { body: 'We moved the launch a week.' }] } as unknown as Facts, NOW);
    // By the instant: as text, the third is after the fourth.
    expect([facts.posts.map((p) => p.body.slice(-1)), unread]).toEqual([['2', '4', '3', '1'], []]);
  });

  it('what nobody read, and nothing waits for, is said', () => {
    const said = (over: object) => checkFacts({ ...BASE, needsAction: undefined, ...over } as unknown as Facts, NOW).said;
    // A session missing from `needsAction` holds every start, so that fact is not one of them.
    expect(said({})).toEqual(['branches', 'triggers', 'notes', 'checkRuns']);
    expect(said({ branches: [], triggers: [], notes: [], checkRuns: {} })).toEqual([]);
  });

  it('a launch that names no session is asked about by its branch, then by its issue', () => {
    const asked = (over: object) => checkFacts({ ...BASE, launches: launch({ session: undefined, at: 'today', ...over }) } as unknown as Facts, NOW).unread;
    expect(asked({})).toEqual(['when claude/tiny-pr01-1 was started ("today" is no time)']);
    expect(asked({ branch: undefined })).toEqual(['when the launch on CUL-1 was started ("today" is no time)']);
    expect(asked({ branch: undefined, row: undefined, issue: undefined, at: AT })).toEqual(['which row a launch that names no session was started for (its `row` is "undefined")']);
  });

  it('what two entries leave out alike is asked for once', () => {
    const prs = [...pr({ number: undefined }), ...pr({ number: undefined, title: 'Tiny PR-03: the writer' })];
    expect(checkFacts({ ...BASE, prs } as unknown as Facts, NOW).unread).toEqual([prLine('open', '?')]);
  });

  // Plain text here stopped the whole run: the reader of prompts took a letter for a session.
  it.each([['a list', []], ['a word', 'none'], ['an object for its words', { [S]: { needs_action: 'Approve or deny Bash' } }]])('what a session asks for, given as %s, is named beside the session it leaves unread', (_how, needsAction) => {
    const { read, starts } = outcome({ launches: launch(), sessions: { [S]: 'blocked' }, needsAction });
    expect(read).toEqual([
      "what each session asks for (the `needsAction` fact: a session to get_session's own words, or to nothing)",
      `whether these sessions sit on a prompt: ${S} (get_session, into \`needsAction\`)`,
    ]);
    expect(starts).toEqual([]);
  });

  // What `list_triggers` gives keeps the message one level down, and names its session and its time
  // in its own way. Read wrong, the next look is booked a second time, or never.
  const ROUTINE = { prompt: '/dispatch wake · Tiny · check-in', nextRunAt: '2026-10-05T22:40:00Z', enabled: true, session: S };
  const raw = { id: 'trig_01', name: 'Tiny check-in', persistent_session_id: S, next_run_at: '2026-10-05T22:40:00.000Z', enabled: true, derived_state: { prompt: ROUTINE.prompt } };
  it.each<[string, unknown, object?]>([
    ['as dispatch writes one', [ROUTINE]],
    ["in the platform's own answer", { data: [raw], has_more: false }],
    ["as the platform's list alone", [raw]],
    ["with the session's other name", [{ ...raw, persistent_session_id: cse }]],
    ['with its message under `message`', [{ ...ROUTINE, prompt: undefined, message: ROUTINE.prompt }]],
    // One that has fired keeps a next time, and will not run at it.
    ['that has fired', { data: [{ ...raw, enabled: false, ended_reason: 'run_once_fired' }], has_more: false }, { enabled: false }],
    ['that does not say whether it is on', [{ ...raw, enabled: undefined }], { enabled: undefined }],
  ])('a routine %s is read', (_how, triggers, over = {}) => {
    const { facts, said } = checkFacts({ ...BASE, triggers } as unknown as Facts, NOW);
    expect([facts.triggers, said]).toEqual([[{ ...ROUTINE, ...over }], ['branches', 'notes', 'checkRuns']]);
  });

  // A look on the second page would be booked again.
  it('the first page of them is no whole list, and it says so', () => {
    const { facts, unread, said } = checkFacts({ ...BASE, triggers: { data: [raw], has_more: true }, branches: [], notes: [], checkRuns: {} } as unknown as Facts, NOW);
    expect([facts.triggers, unread, said]).toEqual([[ROUTINE], [], ['the rest of `triggers` (its answer says there is more)']]);
  });

  it.each([['a word', 'none'], ['an answer of another shape', { routines: [raw] }], ['an empty entry beside a good one', [raw, null]]])('routines given as %s are not read, and it says so', (_how, triggers) => {
    const { facts, unread, said } = checkFacts({ ...BASE, triggers, branches: [], notes: [], checkRuns: {} } as unknown as Facts, NOW);
    expect([facts.triggers, unread, said]).toEqual([undefined, [], ['triggers']]);
  });

  it.each<[string, object, string[]]>([
    ['a time nobody can read', { next_run_at: 'this evening' }, [`when the routine "${ROUTINE.prompt}" runs`]],
    ['no time', { next_run_at: undefined }, [`when the routine "${ROUTINE.prompt}" runs`]],
    ['no time, and turned off', { next_run_at: undefined, enabled: false }, []],
    ["no time, and another command's message", { next_run_at: undefined, derived_state: { prompt: '/dispatch fresh' } }, []],
  ])("a routine with %s holds nothing, and dispatch's own is named", (_how, over, named) => {
    const { facts, unread, said } = checkFacts({ ...BASE, triggers: [{ ...raw, ...over }], branches: [], notes: [], checkRuns: {} } as unknown as Facts, NOW);
    expect([facts.triggers![0].nextRunAt, unread, said]).toEqual([undefined, [], named]);
  });

  it("a pull request's checks are read as a list or as GitHub's own answer, and any other is named by its number", () => {
    const run = { name: 'App (typecheck + jest)', status: 'completed', conclusion: 'success' };
    const { facts, said } = checkFacts({ ...BASE, branches: [], triggers: [], notes: [], checkRuns: { 501: [run], 502: { total_count: 1, check_runs: [run] }, 503: 'green', 504: [null] } } as unknown as Facts, NOW);
    expect([facts.checkRuns, said]).toStrictEqual([{ 501: [run], 502: [run] }, ['checkRuns of #503', 'checkRuns of #504']]);
    // With no number, nothing says whose they are.
    expect(checkFacts({ ...BASE, branches: [], triggers: [], notes: [], checkRuns: [run] } as unknown as Facts, NOW)).toMatchObject({ facts: { checkRuns: undefined }, said: ['checkRuns'] });
  });

  // A gatherer copies GitHub's word for it, or `gh`'s, and any of them read as "not said yet": no
  // note went out for a green one or a conflict, and after two hours it was put on the PM.
  it.each<[string, object, unknown, string[]]>([
    ['true', { mergeable: true }, true, []],
    ...['MERGEABLE', 'clean', 'UNSTABLE', 'blocked', 'behind', 'has_hooks', 'draft', 'true'].map((x): [string, object, unknown, string[]] => [x, { mergeable: x }, true, []]),
    ['false', { mergeable: false }, false, []],
    ...['CONFLICTING', 'dirty', 'false'].map((x): [string, object, unknown, string[]] => [x, { mergeable: x }, false, []]),
    ['null', { mergeable: null }, null, []],
    ['UNKNOWN', { mergeable: 'UNKNOWN' }, null, []],
    ["GitHub's other name for it", { mergeable_state: 'dirty' }, false, []],
    ['both, and the first counts', { mergeable: true, mergeable_state: 'unknown' }, true, []],
    ['left out', {}, undefined, []],
    ['a word nobody knows', { mergeable: 'maybe' }, undefined, ['mergeable of #501']],
  ])('whether it can merge, written %s', (_, over, read, unknown) => {
    const { facts, unread, said } = checkFacts({ ...BASE, branches: [], triggers: [], notes: [], checkRuns: {}, prs: pr(over) } as unknown as Facts, NOW);
    expect([facts.prs[0].mergeable, unread, said]).toEqual([read, [], unknown]);
  });

  it('a note is kept by its session under either name for it', () => {
    const note = { session: S, sha: 'abc1234', at: AT };
    expect(checkFacts({ ...BASE, notes: [{ ...note, session: cse }] } as unknown as Facts, NOW).facts.notes).toEqual([note]);
    expect(checkFacts({ ...BASE, notes: [null, note] } as unknown as Facts, NOW).facts.notes).toEqual([note]);
    for (const notes of [undefined, null, { anything: true }, 'none']) expect(checkFacts({ ...BASE, notes } as unknown as Facts, NOW)).toMatchObject({ facts: { notes: undefined }, said: expect.arrayContaining(['notes']) });
  });

  // The fact beside it is `headShas`, so that is the other name a note's commit gets. A note with none
  // counts for no commit: it goes out again at every run, and nobody hears that the merge waits.
  it('and by its commit under either name for that, where one with none is said', () => {
    const note = { session: S, sha: 'abc1234', at: AT };
    const read = (n: object) => { const { facts, said } = checkFacts({ ...BASE, branches: [], triggers: [], checkRuns: {}, notes: [n] } as unknown as Facts, NOW); return [facts.notes, said]; };
    expect(read(note)).toEqual([[note], []]);
    expect(read({ session: S, headSha: 'abc1234', at: AT })).toEqual([[note], []]);
    expect(read({ session: S, at: AT })).toEqual([[{ ...note, sha: '' }], [`the head sha of the note to ${S}`]]);
  });

  it('a branch is read by its own name, whatever stands before it', () => {
    expect(checkFacts({ ...BASE, branches: ['refs/heads/claude/a-1', 'origin/claude/b-1', 'claude/c-1'] } as unknown as Facts, NOW).facts.branches).toEqual(['claude/a-1', 'claude/b-1', 'claude/c-1']);
    expect(checkFacts({ ...BASE, branches: [{ name: 'claude/a-1' }] } as unknown as Facts, NOW)).toMatchObject({ facts: { branches: undefined }, said: expect.arrayContaining(['branches']) });
  });

  // It says whether an older update may hold a go, a pause or a start that nobody has read.
  it.each<[unknown, string | undefined, string[]]>([
    ['all', 'all', []],
    ['All', 'all', []],
    ['2026-09-21T21:10Z', '2026-09-21T21:10:00Z', []],
    [undefined, undefined, []],
    ['two weeks', undefined, ['how far back the updates were read (`updatesSince` is "two weeks", neither a time nor "all")']],
    [null, undefined, ['how far back the updates were read (`updatesSince` is "null", neither a time nor "all")']],
  ])('how far back the updates go, given as %j', (updatesSince, read, named) => {
    const { facts, unread } = checkFacts({ ...BASE, updatesSince } as unknown as Facts, NOW);
    expect([facts.updatesSince, unread]).toEqual([read, named]);
  });

  it("a session's title is found under its other name", () => {
    const { facts } = checkFacts({ ...BASE, titles: { [cse]: 'The reader' } } as unknown as Facts, NOW);
    expect(facts.titles).toEqual({ [S]: 'The reader' });
  });
});

// ---- every launch ---------------------------------------------------------------------------

// A start is written in up to three places: the dispatcher's list, the project's updates, and
// this session's own record. One that is missed leaves its row free to start a second time.
describe('every launch there is', () => {
  const B = 'claude/tiny-pr03-10052030';
  const rest = `session ${S} · branch ${B} · ${AT} · go`;
  const posted = (...lines: string[]) => ({ updates: [{ body: ['**/dispatch run** · Tiny', '', ...lines].join('\n'), createdAt: AT }] });
  const listed = (over: object = {}) => ({ launches: [{ project: 'Tiny', row: '03', issue: 'CUL-3', session: S, at: AT, ...over }] });
  const made = (over: Partial<Created> = {}): Created[] => [{ session: S, at: AT, slug: 'tiny', row: '03', issue: 'CUL-3', branch: B, ...over }];
  const works = { sessions: { [S]: 'working', [S2]: 'working' } };

  it.each<[string, string, string[]]>([
    ['as the script prints it', `PR-03 · CUL-3 · ${rest}`, ['03']],
    ['with linked ids', `PR-03 · [CUL-3](https://linear.app/x/issue/CUL-3/the-reader) · session [${S}](https://claude.ai/code/${S}) · branch \`${B}\` · ${AT} · go`, ['03']],
    ['in bold, in a list', `- **PR-03** · CUL-3 · ${rest}`, ['03']],
    ['in a numbered list', `2. PR-03 · CUL-3 · ${rest}`, ['03']],
    ['by its issue alone', `adhoc · CUL-3 · ${rest}`, ['03']],
    ['for two rows', `PR-03 + 04 · CUL-3 · ${rest}`, ['03', '04']],
    ['for two rows, each in full', `PR-03 + PR-04 · CUL-3 · ${rest}`, ['03', '04']],
    ['with no session', `PR-03 · CUL-3 · branch ${B} · ${AT} · go`, []],
  ])('a line of an update, %s, is that row\'s', (_k, line, running) => {
    const at = outcome({ ...works, ...posted(line) });
    expect([at.read, at.running, at.launches]).toEqual([[], running, [expect.objectContaining({ project: 'Tiny', issue: 'CUL-3', branch: B, at: AT })]]);
  });

  it('a start that only an older update lists still counts', () => {
    const newest = { body: '**/dispatch run** · Tiny\n\nNothing started.', createdAt: '2026-10-05T21:00:00Z' };
    expect(outcome({ ...works, updates: [newest, ...posted(`PR-03 · CUL-3 · ${rest}`).updates] })).toMatchObject({ read: [], running: ['03'] });
  });

  it('a line that tells of a start in its own words is named, until its session is listed', () => {
    const line = `Launched PR-03 in ${S}, on its own branch`;
    expect(outcome({ ...works, ...posted(line) })).toMatchObject({ read: [`which row started, in the update of ${AT}: "${line}" (add it to \`launches\`)`], starts: [] });
    expect(outcome({ ...works, ...posted(line), ...listed() })).toMatchObject({ read: [], running: ['03'] });
  });

  it.each<[string, Record<string, unknown>, Created[]]>([
    ['the list and an update', { ...listed(), ...posted(`PR-03 · CUL-3 · ${rest}`) }, []],
    ['the list and this session', listed(), made()],
    ['an update and this session', posted(`PR-03 · CUL-3 · ${rest}`), made()],
    ['two updates', { updates: [...posted(`PR-03 · CUL-3 · ${rest}`).updates, ...posted(`PR-03 · CUL-3 · session ${S} · ${AT} · go`).updates] }, []],
    ['all three', { ...listed(), ...posted(`PR-03 · CUL-3 · ${rest}`) }, made()],
    ['the list and a claim, which knows the branch', { ...listed(), claims: [{ issue: 'CUL-3', branch: B, session: S, at: AT }] }, []],
    // Each knows what the other left out: the branch, then the session and the issue.
    ['the list by its branch, and an update', { ...listed({ session: undefined, issue: undefined, branch: B }), ...posted(`PR-03 · CUL-3 · ${rest}`) }, []],
  ])('one start, in %s, is one launch and takes one slot', (_k, facts, created) => {
    const at = outcome({ ...works, ...facts }, created);
    expect(at.launches).toEqual([expect.objectContaining({ project: 'Tiny', row: '03', issue: 'CUL-3', session: S, branch: B })]);
    expect([at.running, at.seen.slots]).toEqual([['03'], 5]);
  });

  it.each<[string, Record<string, unknown>, Created[], string[]]>([
    ["the dispatcher's list over an update, which is how a wrong line is put right", { ...listed({ branch: B }), ...posted(`PR-04 · CUL-4 · ${rest}`) }, [], ['03']],
    ['this session\'s own record over an update', posted(`PR-04 · CUL-4 · ${rest}`), made(), ['03']],
    ["the dispatcher's list over this session's record", listed({ branch: B }), made({ row: '04', issue: 'CUL-4' }), ['03']],
    ['the newer update over the older', { updates: [{ ...posted(`PR-04 · CUL-4 · ${rest}`).updates[0], createdAt: '2026-10-05T20:31:00Z' }, { ...posted(`PR-03 · CUL-3 · ${rest}`).updates[0], createdAt: '2026-10-05T21:00:00Z' }] }, [], ['03']],
    ['both rows over one of them, the update naming both', { ...listed(), ...posted(`PR-03 + 04 · CUL-3 · ${rest}`) }, [], ['03', '04']],
    ['both rows over one of them, the list naming both', { ...listed({ row: '03 + 04' }), ...posted(`PR-03 · CUL-3 · ${rest}`) }, [], ['03', '04']],
  ])('where they differ it takes %s', (_k, facts, created, running) => {
    expect(outcome({ ...works, ...facts }, created)).toMatchObject({ read: [], running });
  });

  it('two sessions on one branch are two launches', () => {
    const at = outcome({ ...works, launches: [...listed({ branch: B }).launches, ...listed({ branch: B, session: undefined }).launches], ...posted(`PR-03 · CUL-3 · session ${S2} · branch ${B} · ${AT} · go`) });
    expect(at.launches.map((l) => l.session)).toEqual([S, S2]);
    const both = outcome({ ...works, ...listed({ branch: B }), ...posted(`PR-03 · CUL-3 · session ${S2} · branch ${B} · ${AT} · go`) });
    expect([both.launches.map((l) => l.session), both.seen.slots]).toEqual([[S, S2], 4]);
  });

  // The name of a project is typed by hand. A branch, an issue of the page or an update is not.
  it.each<[string, Record<string, unknown>, string[]]>([
    ["another project's name, on this project's branch", listed({ project: 'Lantern', branch: B }), ['03']],
    ['a name nobody knows, for an issue of this page', listed({ project: 'Tinny' }), ['03']],
    ["a name nobody knows, in this project's own update", { ...listed({ project: 'Tinny', issue: 'CUL-33' }), ...posted(`PR-03 · CUL-33 · session ${S} · ${AT} · go`) }, ['03']],
    ['the other project it is for', listed({ project: 'Lantern', row: '08', issue: 'CUL-70', branch: 'claude/lantern-pr08-1' }), []],
    ["the other project it is for, whose number is this page's too", listed({ project: 'lantern', issue: 'CUL-71', branch: 'claude/lantern-pr03-1' }), []],
    ["the other project it is for, on a branch that begins like this one's", listed({ project: 'Lantern', row: '08', issue: 'CUL-70', branch: 'claude/tiny-lamp-pr08-1' }), []],
    ['the other project it is for, though an update here names its session', { ...listed({ project: 'Lantern', row: '08', issue: 'CUL-70' }), ...posted(`PR-03 · CUL-3 · ${rest}`) }, []],
  ])('a start listed under %s', (_k, facts, running) => {
    const at = outcome({ ...works, others: [LANTERN], ...facts });
    expect([at.read, at.running, at.launches.map((l) => l.project)]).toEqual([[], running, [running.length ? 'Tiny' : 'Lantern']]);
  });

  it('a start listed with no project, and nothing that says whose it is, is named', () => {
    const at = outcome({ ...listed({ project: undefined, row: '08', issue: 'CUL-70', branch: 'claude/x-1' }), sessions: { [S]: 'gone' } });
    expect(at).toMatchObject({ read: [`which project ${S} was started for (its \`project\` in \`launches\`)`], starts: [] });
  });

  // An update may drop a session this one started. The session still knows.
  it.each<[string, Partial<Created>, string[], string[]]>([
    ["the project's tag", { branch: undefined }, ['03'], []],
    ['the tag of its full name', { slug: 'tiny-a-test-page', branch: undefined }, ['03'], []],
    ["a branch of the project's, and no tag", { slug: undefined, issue: undefined }, ['03'], []],
    ["an issue of the page's, and nothing else", { slug: undefined, branch: undefined, row: undefined }, ['03'], []],
    ['a tag, and neither row nor issue in its prompt', { row: undefined, issue: undefined }, [], [`which row ${S} was started for, here at ${AT} (add it to \`launches\`)`]],
    ["another project's tag", { slug: 'lantern', branch: undefined }, [], []],
    ['nothing that says what it is for', { slug: undefined, branch: undefined, row: undefined, issue: undefined }, [], []],
  ])('a session made here with %s, which no update lists', (_k, over, running, read) => {
    const at = outcome({ ...works, ...posted('Nothing started.') }, made(over));
    expect([at.running, at.read]).toEqual([running, read]);
  });

  // Dispatch claims an issue on the row's own branch before it starts the session, then writes the
  // session's id in the reply. A crash before the update leaves only that.
  const CLAIMED = 'claude/tiny-pr03-10052000';
  const claimed = (over: object = {}) => ({ claims: [{ issue: 'CUL-3', branch: CLAIMED, at: '2026-10-05T20:00:00Z', ...over }] });
  it('a claim on one of its branches, with a session in the reply, is a start', () => {
    const at = outcome({ ...works, ...claimed({ session: cse }) });
    expect(at).toMatchObject({ read: [], running: ['03'], launches: [{ project: 'Tiny', row: '03', issue: 'CUL-3', session: S, branch: CLAIMED, at: '2026-10-05T20:00:00Z' }] });
    expect(outcome({ ...works, ...claimed({ session: S, branch: 'claude/tiny-adhoc-10052000', issue: 'CUL-99' }) }).launches).toMatchObject([{ row: 'CUL-99', issue: 'CUL-99', session: S }]);
  });

  it.each<[string, object, object[]]>([
    ['on the branch of a row with a letter', { branch: 'claude/tiny-pr03b-10052000' }, [{ row: '03b', issue: 'CUL-3' }]],
    ['that was released', { released: true }, []],
    ["on another project's branch", { branch: 'claude/lantern-pr03-10052000' }, []],
    ["on a branch that is not dispatch's", { branch: 'claude/x-1' }, []],
  ])('a claim that names its session, %s', (_k, over, launches) => {
    const at = outcome({ ...works, ...claimed({ session: S, ...over }) });
    expect([at.read, at.launches]).toEqual([[], launches.map((l) => expect.objectContaining(l))]);
  });

  const LONE = `which session CUL-3 was claimed for on ${CLAIMED}, at 2026-10-05T20:00:00Z: its id is in the reply under the claim (into the claim's \`session\`). With none there, look for the session by its title in list_sessions, and only where there is none release the claim`;
  it.each<[string, Record<string, unknown>, string[]]>([
    ['and nothing else to show for it', claimed(), [LONE]],
    ['half an hour ago', claimed({ at: '2026-10-05T20:40:19Z' }), []],
    ['a second more than that', claimed({ at: '2026-10-05T20:40:18Z' }), [LONE.replace('2026-10-05T20:00:00Z', '2026-10-05T20:40:18Z')]],
    ['and released', claimed({ released: true }), []],
    ["on a branch that is not dispatch's", claimed({ branch: 'claude/x-1' }), []],
    ["on another project's branch", claimed({ branch: 'claude/lantern-pr03-10052000' }), []],
    ['with a launch on its branch', { ...claimed(), ...listed({ branch: CLAIMED }) }, []],
    ['with a pull request on its branch', { ...claimed(), prs: pr({ title: 'Tiny PR-03: the reader', headRef: CLAIMED }) }, []],
  ])('a claim that names no session, %s', (_k, facts, read) => {
    expect(outcome({ ...works, ...facts }).read).toEqual(read);
  });

  it("one for an issue that is no row, on a branch of the project's, takes a slot", () => {
    const at = outcome({ ...works, ...posted('Nothing started.') }, made({ slug: undefined, row: undefined, issue: 'CUL-99', branch: 'claude/tiny-adhoc-10052030' }));
    expect([at.running, at.seen.slots]).toEqual([[], 5]);
  });
});
