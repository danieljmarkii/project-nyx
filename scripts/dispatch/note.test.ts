// The daily note (CUL-3387): what it says, what it says when a part could not be read, and the
// command the scheduled session runs, over stand-ins for git, gh and curl.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { deviceFrom, failedLine, lastNote, mergesFrom, phoneLine, PHONE_MAX, plain, postedToday, renderNote, type Ask, type NoteFacts } from './note.ts';

const NOW = '2026-12-29T13:45:30Z'; // Tue 07:45 in Chicago
const LAST = '2026-12-28T13:45:20Z';
const last = (at: string) => ({ at, merged: at, asked: at });

const ask = (n: number, over: Partial<Ask> = {}): Ask => ({ id: `CUL-${n}`, title: `Question ${n}`, createdAt: '2026-11-01T00:00:00Z', priority: 3, labels: ['Waiting on PM'], ...over });
const merge = (pr: number, at: string, app = false) => ({ pr, title: `Change ${pr}`, at, app });
const facts = (over: Partial<NoteFacts> = {}): NoteFacts => ({
  now: NOW,
  last: last(LAST),
  repo: 'o/r',
  merges: [merge(11, '2026-12-28T20:00:00Z', true), merge(10, '2026-12-28T13:00:00Z', true), merge(9, '2026-11-19T18:00:00Z', true), merge(12, '2026-12-28T21:00:00Z')],
  asks: [ask(1), ask(2, { createdAt: '2026-12-28T15:00:00Z' })],
  ready: [{ pr: 20, title: 'Held', movedAt: '2026-12-28T12:00:00Z' }],
  device: { build: { name: 'TestFlight 62', day: '2026-11-19' }, checks: 35 },
  ...over,
});

describe('the note', () => {
  it('says what merged, what needs the PM and what is in no phone build', () => {
    expect(renderNote(facts())).toBe([
      '**Daily note** · Dec 29 07:45 CT',
      '',
      '**Merged since Dec 28 07:45 CT:** 2',
      '- [#12](https://github.com/o/r/pull/12) Change 12',
      '- [#11](https://github.com/o/r/pull/11) Change 11',
      '',
      '**Needs you:** 2 items, 1 new',
      '- [CUL-2](https://linear.app/projectnyx/issue/CUL-2) Question 2',
      '- [CUL-1](https://linear.app/projectnyx/issue/CUL-1) Question 1',
      '- Ready, not merged: [#20](https://github.com/o/r/pull/20) Held',
      '',
      '**Not in a phone build:** 2 app changes since TestFlight 62 (code to 2026-11-19)',
      '- 35 phone checks not ticked on [CUL-2895](https://linear.app/projectnyx/issue/CUL-2895)',
      '',
      `Read to: merges ${NOW}, questions ${NOW}`,
    ].join('\n'));
    expect(phoneLine(facts())).toBe('Merged: 2. Needs you: 2 items (1 new), 1 pull request ready. Not in a phone build: 2 app changes.');
  });

  it('arrives on a day nothing happened, and says so', () => {
    const f = facts({ merges: [], asks: [], ready: [] });
    expect(renderNote(f)).toContain('CT:** nothing\n\n**Needs you:** no items\n\n**Not in a phone build:** 0 app changes');
    expect(phoneLine(f)).toBe('Merged: nothing. Needs you: nothing. Not in a phone build: 0 app changes.');
  });

  it('starts where the last one ended, so a missed morning loses nothing; with none, a day back', () => {
    expect(renderNote(facts({ last: last('2026-12-25T13:45:00Z') }))).toContain('**Merged since Dec 25 07:45 CT:** 3\n');
    expect(renderNote(facts({ last: undefined }))).toContain('since Dec 28 07:45 CT');
  });

  // Tuesday could not read main: Wednesday starts at Monday's read, and nothing merged between is lost.
  it('a part that could not be read starts again where it was last read, and a merge during the post is in the next note', () => {
    const gone = { unread: 'no network' };
    const next = (f: NoteFacts, createdAt: string) => lastNote([{ body: renderNote(f), createdAt }]);
    expect(next(facts({ merges: gone }), '2026-12-29T13:47:00Z')).toEqual({ at: '2026-12-29T13:47:00Z', merged: LAST, asked: NOW });
    expect(next(facts({ asks: gone }), '2026-12-29T13:47:00Z')).toMatchObject({ merged: NOW, asked: LAST });
    const wed = { now: '2026-12-30T13:45:00Z', last: next(facts(), '2026-12-29T13:47:00Z') };
    expect(renderNote(facts({ ...wed, merges: [merge(30, '2026-12-29T13:46:00Z')] }))).toContain('Change 30');
  });

  it('puts what is new first, then harm, then by priority with none last, then the oldest', () => {
    const asks = [
      ask(1, { priority: 0 }), ask(2, { priority: 4 }), ask(3, { priority: 4, createdAt: '2026-10-01T00:00:00Z' }),
      ask(4, { priority: 4, labels: ['Live harm'] }), ask(5, { priority: 4, createdAt: '2026-12-28T15:00:00Z' }),
    ];
    const ids = (list: Ask[]) => [...renderNote(facts({ asks: list })).matchAll(/^- \[(CUL-\d+)\]\S* Question/gm)].map((m) => m[1]);
    expect(ids(asks)).toEqual(['CUL-5', 'CUL-4', 'CUL-3']);
    expect(ids(asks.slice(0, 3))).toEqual(['CUL-3', 'CUL-2', 'CUL-1']);
    expect(renderNote(facts({ asks }))).toContain('- and 2 more');
  });

  it('counts what the PM can act on, by the queue\'s rule, and names what waits for its project', () => {
    const asks = [ask(1), ask(2, { projectStarted: false }), ask(3, { labels: ['Parked until its track starts'] })];
    expect(renderNote(facts({ asks }))).toContain('**Needs you:** 1 item, 0 new; 2 more wait for their project to start');
  });

  it('lists a ready pull request for two weeks, then only counts it', () => {
    const old = { pr: 3, title: 'Old', movedAt: '2026-12-15T13:45:00Z' };
    const f = facts({ ready: [old, { ...old, pr: 4, movedAt: '2026-12-15T13:46:00Z' }] });
    expect(renderNote(f)).toContain('- Ready, not merged: [#4](https://github.com/o/r/pull/4) Old\n- 1 more ready pull request untouched for over 14 days');
    expect(phoneLine(f)).toContain('2 pull requests ready.');
    expect(phoneLine(facts({ asks: [], ready: [old] }))).toContain('Needs you: 1 pull request ready.');
  });

  it('a part nobody could read says so, takes no other with it, and is never a zero', () => {
    const gone = { unread: 'no answer' };
    expect(renderNote(facts({ merges: gone }))).toMatch(/\*\*Merged:\*\* not read \(no answer\)[\s\S]*2 items[\s\S]*\*\*Not in a phone build:\*\* not read \(no answer\)\n- 35 phone checks/);
    expect(renderNote(facts({ asks: gone, ready: gone }))).toContain('**Needs you:** not read (no answer)\n- Pull requests not read (no answer)');
    expect(renderNote(facts({ device: gone }))).toMatch(/\*\*Not in a phone build:\*\* not read \(no answer\)\n\nRead to/);
    expect(renderNote(facts({ device: { checks: 1 } }))).toContain('not read (the newest phone build is not written on CUL-2895)\n- 1 phone check ');
    expect(phoneLine(facts({ merges: gone, asks: gone, ready: gone, device: gone }))).toBe('Merged: not read. Needs you: questions not read, pull requests not read. Not in a phone build: not read.');
  });

  it('the phone line fits a notice and carries no title', () => {
    const asks = Array.from({ length: 9999 }, (_, i) => ask(i, { title: 'SECRET', createdAt: NOW }));
    const ready = Array.from({ length: 9999 }, (_, i) => ({ pr: i, title: 'SECRET', movedAt: NOW }));
    const line = phoneLine(facts({ asks, ready, merges: Array.from({ length: 9999 }, (_, i) => ({ ...merge(i, NOW, true), title: 'SECRET' })) }));
    expect(line.length).toBeLessThanOrEqual(PHONE_MAX);
    expect(line).not.toContain('SECRET');
    expect(failedLine(`a\n${'b'.repeat(400)}`)).toHaveLength(PHONE_MAX);
    expect(failedLine('a\nb')).toBe('The daily note failed: a b');
  });
});

describe('what it reads', () => {
  it('a day is a Chicago day: one note each', () => {
    expect(postedToday({ now: '2026-12-30T04:00:00Z', last: last(LAST.replace('28', '29')) })).toBe(true); // 22:00 on the 29th
    expect(postedToday({ now: '2026-12-30T07:00:00Z', last: last(LAST.replace('28', '29')) })).toBe(false);
    expect(postedToday({ now: NOW })).toBe(false);
  });

  it('the last note is the newest comment that is one', () => {
    const c = (createdAt: string, body = '**Daily note** · x') => ({ createdAt, body });
    expect(lastNote([c('2026-12-23T00:00:00Z'), c('2026-12-24T00:00:00Z'), c('2026-12-26T00:00:00Z', 'Nice. **Daily note** works')])).toEqual(last('2026-12-24T00:00:00Z'));
    expect(lastNote([])).toBeUndefined();
  });

  it('a merge from main\'s log: its number, its title without ids, and whether the app changed', () => {
    const log = '\x1e2026-12-28T13:21:42-06:00\x1fWeight: a `fix` (CUL-1, CUL-2) (#7)\n\nlib/a.ts\n\x1e2026-12-27T00:00:00Z\x1fTests\n\nlib/a.test.ts\ndocs/lib/b.md\n';
    expect(mergesFrom(log)).toEqual([
      { pr: 7, title: 'Weight: a fix', at: '2026-12-28T13:21:42-06:00', app: true },
      { title: 'Tests', at: '2026-12-27T00:00:00Z', app: false },
    ]);
    expect(mergesFrom('\n')).toEqual([]);
    const app = (file: string) => mergesFrom(`\x1e${NOW}\x1fx\n\n${file}\n`)[0].app;
    expect(['app.json', 'package.json', 'index.ts', 'patches/x.patch'].map(app)).toEqual([true, true, true, true]);
    expect(['eas.json', 'docs/app.json', 'scripts/x.ts'].map(app)).toEqual([false, false, false]);
    expect(plain('See [this](http://x) <b>')).toBe('See this(http://x) b');
  });

  it('the build line, plain or bold, and the boxes not ticked in the script and its comments', () => {
    const text = 'TL;DR\n\n**Newest phone build:** TestFlight 62, code to 2026-11-19 (whoever cuts one updates it)\n\n- [ ] a\n- [x] b\n  - [ ] c';
    expect(deviceFrom(text, ['- [ ] d', 'no box'])).toEqual({ build: { name: 'TestFlight 62', day: '2026-11-19' }, checks: 3 });
    expect(deviceFrom('Newest phone build: TestFlight 63, code to 2026-12-30', [])).toEqual({ build: { name: 'TestFlight 63', day: '2026-12-30' }, checks: 0 });
    expect(deviceFrom('Newest phone build: not known', [])).toEqual({ checks: 0 });
  });

  it('a change merged later on the build\'s last day of code is taken to be in it', () => {
    const at = (iso: string) => renderNote(facts({ merges: [merge(1, iso, true)] }));
    expect(at('2026-11-20T05:00:00Z')).toContain('0 app changes'); // 23:00 on the 19th
    expect(at('2026-11-20T07:00:00Z')).toContain('1 app change since');
  });
});

describe('the command a scheduled session runs', () => {
  const ROOT = path.resolve(__dirname, '../..');
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'note-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  // `curl` answers as Linear and keeps what was posted, so a second run reads the first one's note.
  function bin(over: { git?: string; gh?: string; curl?: string; before?: string } = {}) {
    const script = (name: string, body: string) => fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node\nconst fs = require('fs'); const args = process.argv.slice(2).join(' '); const kept = ${JSON.stringify(path.join(dir, 'posted'))};\n${body}\n`, { mode: 0o755 });
    script('git', over.git ?? `
      if (args.includes('is-shallow')) console.log('false');
      else if (args.includes('get-url')) console.log('http://proxy/git/o/r');
      else if (args.includes(' log ')) console.log('\\x1e' + new Date(Date.now() - 6e4).toISOString() + '\\x1fA change (#5)\\n\\napp/x.tsx');`);
    script('gh', over.gh ?? `
      const pr = (number, draft, full_name) => ({ number, draft, title: 'P' + number, updated_at: new Date().toISOString(), head: { repo: { full_name } } });
      console.log(JSON.stringify([pr(1, false, 'o/r'), pr(2, true, 'o/r'), pr(3, false, 'stranger/r')]));`);
    script('curl', over.curl ?? `
      const line = fs.readFileSync(0, 'utf8').split('\\n').find((l) => l.startsWith('data-binary'));
      const { query, variables } = JSON.parse(JSON.parse(line.slice('data-binary = '.length)));
      const nodes = fs.existsSync(kept) ? [{ body: fs.readFileSync(kept, 'utf8'), createdAt: new Date().toISOString() }] : [];
      const say = (data) => console.log(JSON.stringify({ data }));
      ${over.before ?? ''}
      if (query.includes('commentCreate')) { fs.writeFileSync(kept, JSON.stringify(variables).match(/\\*\\*Daily note.*?"/)[0].replace(/\\\\n/g, '\\n')); say({ commentCreate: { success: true, comment: { id: 'c', url: 'u' } } }); }
      else if (query.includes('issues(')) say({ issues: { nodes: [], pageInfo: { hasNextPage: false } } });
      else say({ issue: { id: 'i', identifier: 'CUL-1', url: 'u', description: 'Newest phone build: TestFlight 1, code to 2026-01-01', comments: { nodes } } });`);
  }
  const run = (...args: string[]) => {
    const r = spawnSync('node', ['--experimental-strip-types', '--no-warnings', path.join(ROOT, 'scripts/dispatch/noteCli.ts'), ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    return { status: r.status, last: r.stdout.trimEnd().split('\n').at(-1), text: r.stdout };
  };
  const posted = () => fs.existsSync(path.join(dir, 'posted'));

  it('posts once a day and ends with the phone line; without --post it writes nothing', () => {
    bin();
    const GOOD = 'Phone: Merged: 1. Needs you: 1 pull request ready. Not in a phone build: 1 app change.';
    expect(run()).toMatchObject({ status: 0, last: GOOD });
    expect(posted()).toBe(false);
    expect(run('--post')).toMatchObject({ status: 0, last: GOOD });
    expect(posted()).toBe(true);
    expect(run('--post')).toMatchObject({ status: 0, last: 'Phone: none' });
  });

  it('still posts when GitHub refuses it, and says which part is missing', () => {
    bin({ gh: "console.error('HTTP 403'); process.exit(1);" });
    const r = run('--post');
    expect(r).toMatchObject({ status: 0, last: 'Phone: Merged: 1. Needs you: pull requests not read. Not in a phone build: 1 app change.' });
    expect(r.text).toContain('- Pull requests not read (gh api: HTTP 403)');
    expect(posted()).toBe(true);
  });

  it('never counts from a main it could not refresh', () => {
    bin({ git: "if (args.includes('fetch')) { console.error('no network'); process.exit(1); } console.log(args.includes('get-url') ? 'https://github.com/o/r.git' : 'false');" });
    expect(run().last).toContain('Merged: not read.');
  });

  it('reads every page of the questions, and leaves out what waits for its project', () => {
    bin({ before: `if (query.includes('issues(')) {
        const q = (n, type) => ({ identifier: 'CUL-' + n, title: 'Q', createdAt: '2026-01-01T00:00:00Z', priority: 1, labels: { nodes: [] }, project: { status: { type } } });
        return say({ issues: variables.after ? { nodes: [q(3, 'started')], pageInfo: { hasNextPage: false } } : { nodes: [q(1, 'started'), q(2, 'planned')], pageInfo: { hasNextPage: true, endCursor: 'x' } } });
      }` });
    const r = run();
    expect(r.last).toContain('Needs you: 2 items (0 new), ');
    expect(r.text).toContain('; 1 more wait for their project to start');
  });

  it('a note Linear refuses at the last step fails aloud', () => {
    bin({ before: "if (query.includes('commentCreate')) { console.error('refused'); process.exit(7); }" });
    const r = run('--post');
    expect(r.status).toBe(1);
    expect(r.last).toMatch(/^Phone: The daily note failed: linear\.sh comment: /);
  });

  it('a note that cannot be read for fails aloud', () => {
    bin({ curl: "console.error('refused'); process.exit(7);" });
    const r = run('--post');
    expect(r.status).toBe(1);
    expect(r.last).toMatch(/^Phone: The daily note failed: Linear could not be reached/);
  });
});
