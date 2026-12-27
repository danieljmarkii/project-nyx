// The dispatcher's memory (CUL-1615, CUL-3367): its launch and closing lines as a session writes
// them and as Linear stores them, who runs the project, what an update may not say, and what the
// updates remember against GitHub. The command line around it is driven in cli.test.ts.

import { checkFacts } from './facts.ts';
import type { Pointer } from './go.ts';
import type { PrFact, SessionBucket } from './plan.ts';
import type { Created } from './record.ts';
import {
  carriedIn,
  checkInFrom,
  closingLine,
  closingLines,
  due,
  handoffLines,
  isMemory,
  launchLine,
  memoryCheck,
  parseLaunchLines,
  prSafe,
  runPosts,
  titleOf,
  unreadLaunches,
  validateStatusUpdate,
  whoRuns,
  type Closing,
  type Post,
} from './status.ts';

const [OLD, ME, NEXT, THIRD, CHILD] = ['session_01Old', 'session_01Me', 'session_01Next', 'session_01Third', 'session_01Child'];
const NOW = '2026-12-24T18:00:00Z';
const POSTED = '2026-12-24T17:30:04.120Z'; // the time Linear gives an update
const PAUSE = '2026-12-24T17:10:00Z';

const run = (...lines: string[]) => ['**/dispatch run**', '', 'Two rows merged.', '', ...lines].join('\n');
const post = (body: string, at = POSTED): Post => ({ body, at });
// As the command reads them: through the check every fact passes, which puts them in order.
const read = (posts: Post[]) => checkFacts({ now: NOW, project: { name: 'Fixture go', description: '' }, prs: [], issues: {}, claims: [], launches: [], sessions: {}, mainMigrations: [], updates: posts.map((p) => ({ body: p.body, createdAt: p.at })) }, NOW).facts.posts;
const linked = (id: string) => `[${id}](https://linear.app/example/issue/${id}/the-third-printer)`;

const GO: Pointer = { session: OLD, offer: '0f8e2c1a-1111-4abc-8def-0123456789ab', go: '0f8e2c1a-2222-4abc-8def-0123456789ab', at: '2026-12-24T16:05:00Z' };
// Every line with something on it, and every line with nothing.
const FULL: Closing = {
  dispatcher: OLD,
  teach: '03 + 04',
  checkIn: '2026-12-25T13:41:00Z',
  go: GO,
  pausedAt: PAUSE,
  out: [{ name: '07', at: '2026-12-24T16:20:00Z' }, { name: 'CUL-9012', at: '2026-12-24T16:30:00Z' }],
  queued: [{ name: '05 + 06', at: '2026-12-24T15:00:00Z', what: 'The third printer reads the tag' }, { name: 'CUL-9011', at: '2026-12-24T15:10:00Z' }],
  readTo: { session: OLD, id: '7c1d2e3f-3333-4abc-8def-0123456789ab', at: '2026-12-24T17:10:00Z' },
};
const EMPTY: Closing = { dispatcher: ME, out: [], queued: [] };

describe('a launch line', () => {
  const REST = 'session session_01Child · branch claude/fixture-go-pr03-12241705 · 2026-12-24T17:05:00Z';
  const LINE = `PR-03 · CUL-9003 · ${REST} · go`;
  const READ = { row: '03', issue: 'CUL-9003', session: CHILD, branch: 'claude/fixture-go-pr03-12241705', at: '2026-12-24T17:05:00Z', how: 'go' };

  // One nobody reads is a row with no session, and that row starts a second time.
  it.each<[string, string, Partial<typeof READ>?]>([
    ['as a session is told to write it', `* ${LINE}`],
    ['with no bullet', LINE],
    ['under a dash', `- ${LINE}`],
    ['in a numbered list', `1. ${LINE}`],
    ['in a list numbered with a bracket', `  12) ${LINE}`],
    ['with its issue a link', `* ${LINE.replace('CUL-9003', linked('CUL-9003'))}`],
    ['with its issue a tag', `* ${LINE.replace('CUL-9003', '<issue id="0c1d2e3f">CUL-9003</issue>')}`],
    ['with its row in bold', `* ${LINE.replace('PR-03', '**PR-03**')}`],
    ['with its ids in code marks', `* ${LINE.replace(/session_\w+|claude\/[\w-]+/g, '`$&`')}`],
    ['with its underscores escaped', `* ${LINE.replace(/_/g, '\\_')}`],
    ['with words beside its issue', `* ${LINE.replace('CUL-9003', 'CUL-9003 (with CUL-9004)')}`],
    ['with a time that has no seconds', `* ${LINE.replace('17:05:00Z', '17:05Z')}`, { at: '2026-12-24T17:05Z' }],
    ['with no word on how it started', `* ${LINE.replace(' · go', '')}`, { how: undefined }],
    ['for a row that ships two', `* ${LINE.replace('PR-03', 'PR-03 + 04')}`, { row: '03 + 04' }],
    ['for a row that ships two, each written out', `* ${LINE.replace('PR-03', 'PR-03 + PR-04')}`, { row: '03 + 04' }],
    ['for a row with a letter', `* ${LINE.replace('PR-03', 'PR-03b')}`, { row: '03b' }],
    ['for an issue with no row', `* adhoc · CUL-9003 · ${REST} · adhoc`, { row: 'adhoc', how: 'adhoc' }],
    ['for an issue that stands in for its row', `* ${linked('CUL-9003')} · ${linked('CUL-9003')} · ${REST} · adhoc`, { row: 'CUL-9003', how: 'adhoc' }],
    ['from before the one go', `* PR-03 · CUL-9003 · ${REST} · auto`, { how: 'auto' }],
  ])('%s, is read whole', (_how, line, also = {}) => {
    expect(parseLaunchLines(`Launched:\n\n${line}\n\nNothing else.`)).toEqual([{ ...READ, ...also, raw: line }]);
  });

  it('is no line about a row that names no session and no branch', () => {
    expect(parseLaunchLines('* PR-03 · CUL-9003 · merged as #903\n* PR-03 waits for claude/fixture-go-pr01-12241600')).toEqual([]);
  });

  it.each(['picked', 'queued', 'adhoc', 'go'] as const)('that this module writes reads back: %s', (how) => {
    const l = { project: 'Fixture go', row: how === 'adhoc' ? 'CUL-9003' : '03', issue: 'CUL-9003', session: CHILD, branch: READ.branch, at: READ.at, how };
    expect(parseLaunchLines(launchLine(l))[0]).toMatchObject({ ...READ, row: how === 'adhoc' ? 'adhoc' : '03', how });
  });

  it('in words of its own is named, unless a session in it is known already', () => {
    const own = [
      `- Launched ${linked('CUL-9003')}, session_01Child, branch \`claude/fixture-go-pr03-12241705\`.`,
      'Relaunching PR-03 in session_01Child',
      'PR-03 (the third printer): session session_01Child',
      '**CUL-9003** is in session_01Child now',
      '| PR-03 | session_01Child | claude/fixture-go-pr03-12241705 |',
      '| PR-03 | session_01Child | at work |',
      'The PM typed "go 03". PR-03 is running on `claude/fixture-go-pr03-12241705`, session session_01Child.',
    ];
    const text = [...own, `* ${LINE}`, 'The PM typed "go 03", so claude/fixture-go-pr03-12241705 is building it.', 'This session took over from session_01Child.', 'Started two rows.'].join('\n');
    expect(unreadLaunches(text, new Set())).toEqual([
      'Launched CUL-9003, session_01Child, branch claude/fixture-go-pr03-12241705.',
      'Relaunching PR-03 in session_01Child',
      'PR-03 (the third printer): session session_01Child',
      'CUL-9003 is in session_01Child now',
      '| PR-03 | session_01Child | claude/fixture-go-pr03-12241705 |',
      '| PR-03 | session_01Child | at work |',
      'The PM typed "go 03". PR-03 is running on claude/fixture-go-pr03-12241705, session session_01Child.',
    ]);
    expect(unreadLaunches(text, new Set([CHILD]))).toEqual([]);
  });
});

describe('the closing lines', () => {
  it('say none on every line that has nothing', () => {
    expect(closingLines(EMPTY)).toEqual(['Dispatcher: session_01Me', 'Teach: none', 'Check-in: none', 'Go: none', 'Paused: none', 'Left out: none', 'Queued: none', 'Read to: none']);
    expect(closingLines({ ...EMPTY, readTo: { session: ME } }).at(-1)).toBe('Read to: session_01Me · none');
  });

  // Whatever is lost here is a pause that lifts itself, or a row the PM took out that starts.
  it.each<[string, (lines: string) => string]>([
    ['as they were posted', (t) => t],
    ['with each issue a link', (t) => t.replace(/CUL-\d+/g, linked)],
    ['with each issue a tag', (t) => t.replace(/CUL-\d+/g, '<issue id="0c1d2e3f">$&</issue>')],
    ['as a list', (t) => t.replace(/^/gm, '* ')],
    ['as a list under dashes', (t) => t.replace(/^/gm, '- ')],
    ['as a numbered list', (t) => t.replace(/^/gm, '3. ')],
    ['with each name in bold', (t) => t.replace(/^[^:]+:/gm, '**$&**')],
    ['with each value in code marks', (t) => t.replace(/: (.*)$/gm, ': `$1`')],
    ['with every mark escaped', (t) => t.replace(/[_()+·-]/g, '\\$&')],
  ])('are read back whole %s', (_how, rewritten) => {
    const p = post(run(rewritten(closingLines({ ...FULL, successor: NEXT }).join('\n'))));
    const read = carriedIn([p]);
    expect({ ...read, readTo: [...read.readTo] }).toEqual({
      go: [GO],
      pauses: [PAUSE],
      out: FULL.out.map((x) => ({ ...x, posted: POSTED })),
      queued: FULL.queued,
      readTo: [[OLD, { id: FULL.readTo!.id, at: FULL.readTo!.at, posted: POSTED }]],
      notes: [],
    });
    expect([closingLine(p.body, 'Teach'), closingLine(p.body, 'Check-in')]).toEqual(['PR-03 + 04', FULL.checkIn]);
    expect(whoRuns({ posts: [p], self: ME, sessions: { [NEXT]: 'working' }, now: NOW })).toEqual({ mine: false, session: NEXT, at: POSTED });
    expect(due(p, { ...FULL, dispatcher: NEXT })).toEqual([]);
  });

  // One mark left in it splits the entry, and the row is no longer queued.
  it.each([
    ['The third printer', 'The third printer'],
    ['Print, then (once) check · the tag, twice over', 'Print then once check the tag'],
    [`The [third printer](https://example.com/a) of ${linked('CUL-9003')} + 4`, 'The third printer of CUL 9003'],
    ['**Étiquette** für `Tür` 7: наклейка', 'Étiquette für Tür 7 наклейка'],
    ['—', ''],
  ])('carry the title %j as %j', (title, what) => {
    expect(titleOf(title)).toBe(what);
    const queued = [{ name: '03', at: PAUSE, ...(what && { what }) }, { name: '04', at: PAUSE }];
    expect(carriedIn([post(run(...closingLines({ ...EMPTY, queued })))])).toMatchObject({ queued, notes: [] });
    expect(closingLines({ ...EMPTY, queued })[6]).toBe(`Queued: PR-03 (${PAUSE}${what && ` · ${what}`}), PR-04 (${PAUSE})`);
  });

  it('are the last lines that open with their names, whatever the digest above says', () => {
    const digest = 'Nothing new. Queued: PR-06 went out earlier.\nQueued: two rows wait for the tag.';
    expect(closingLine(run(digest, '', 'Queued: PR-03'), 'Queued')).toBe('PR-03');
    expect(closingLine(run('Nothing new. Queued: PR-06 went out earlier.'), 'Queued')).toBeUndefined();
  });

  it('from before a line existed say nothing of it, and took in all that was typed until they were posted', () => {
    const old = run(`Dispatcher: ${OLD}`, 'Teach: none in flight (PR-02 delivered)', 'Check-in: none armed (nothing in flight)', 'Auto: PR-05, PR-06', 'Queued: 07 (after PR-02, PR-05), 08 (picked by hand; after PR-06), 03');
    const read = carriedIn([post(old)]);
    expect({ ...read, readTo: [...read.readTo] }).toEqual({
      go: [],
      pauses: [],
      out: [],
      queued: [{ name: '03', at: POSTED }],
      readTo: [[OLD, { at: POSTED, posted: POSTED }]],
      notes: ['07 (after PR-02, PR-05)', '08 (picked by hand; after PR-06)'].map((x) => `"${x}" on the last \`Queued:\` line is not carried on. Ask for "go <row>", and write what it waits for in that issue's \`waits\``),
    });
  });
});

describe('what the posted updates remember', () => {
  const EARLIER = '2026-12-24T14:00:00Z';
  const OLDEST = '2026-12-24T09:00:00Z';

  it("come newest first by Linear's own time, as an instant and never as text", () => {
    const [noon, five, half] = ['2026-12-24T12:00:00Z', '2026-12-24T17:00:00Z', '2026-12-24T17:00:00.500Z'].map((at) => post(`posted ${at}`, at));
    expect(read([noon, five, half])).toEqual([half, five, noon]);
  });

  it('are a run or a pause by their first line, and by nothing they quote', () => {
    const [spaced, pause, progress, quoting] = [`\n${run('Go: none')}`, `**/dispatch pause** · Fixture go · ${PAUSE}`, '**/dispatch progress**\n\nTwo merged.', 'Quoting `**/dispatch run**` and `**/dispatch pause**`'];
    const posts = [spaced, pause, progress, quoting].map((b) => post(b));
    expect(runPosts(posts).map((p) => p.body)).toEqual([spaced]);
    expect(posts.map((p) => isMemory(p.body))).toEqual([true, true, false, false]);
    expect(carriedIn(posts).pauses).toEqual([POSTED]);
  });

  it.each<[string, string, string[]]>([
    ['its own time', `Paused: ${PAUSE}`, [PAUSE]],
    ['its own time, with no seconds', 'Paused: 2026-12-24T17:10Z', [PAUSE]],
    // Undated, it would be older than any go and stop nothing. The update's own time stops it.
    ['words for a time', 'Paused: since lunch', [POSTED]],
    ['a time in another form', 'Paused: 2026-12-24 17:10 UTC', [POSTED]],
    ['an hour no clock has', 'Paused: 2026-12-24T24:10Z', [POSTED]],
    ['a time after the update that says it', 'Paused: 2026-12-24T20:30:00Z', [POSTED]],
    ['none', 'Paused: none', []],
    ['a dash for none', 'Paused: —', []],
  ])('a pause on a run is dated: %s', (_what, line, want) => {
    expect(carriedIn([post(run(line))]).pauses).toEqual(want);
  });

  // `/dispatch pause` is posted by whichever chat the PM typed it in, and its words can carry a
  // local hour with a Z on it: five hours early, it would stand before the go it stops.
  it("a posted pause is dated by Linear's time, never by its words", () => {
    expect(carriedIn([post('**/dispatch pause** · Fixture go · 2026-12-24T11:10:00Z')]).pauses).toEqual([POSTED]);
  });

  // Two chats can post within a minute of each other, each without having read the other.
  it('a newer "none" takes back no go, no pause and no row left out', () => {
    const older = run(`Dispatcher: ${OLD}`, ...closingLines(FULL).slice(3));
    const { go, pauses, out } = carriedIn([post(run(...closingLines(EMPTY))), post(older, EARLIER)]);
    expect({ go, pauses, out }).toEqual({ go: [GO], pauses: [EARLIER], out: FULL.out.map((x) => ({ ...x, at: EARLIER, posted: EARLIER })) });
  });

  it.each<[string, string, { name: string; at: string }[]]>([
    ['with a time', 'Left out: PR-07 (2026-12-24T16:20:00Z), CUL-9012 (2026-12-24T16:30Z)', FULL.out],
    ['with none, as they were once written', 'Left out: PR-07, PR-05 + 06', [{ name: '07', at: POSTED }, { name: '05 + 06', at: POSTED }]],
    ['with words beside it', 'Left out: PR-07 until the tag is cut, CUL-9012 (since lunch)', [{ name: '07', at: POSTED }, { name: 'CUL-9012', at: POSTED }]],
  ])('a row left out stays out: %s', (_what, line, want) => {
    expect(carriedIn([post(run(line))]).out).toEqual(want.map((x) => ({ ...x, posted: POSTED })));
  });

  it('a queued row is on the newest run or on none, and waits since the run that first carried it', () => {
    const all = (...lines: string[]) => carriedIn(lines.map((l, i) => post(run(l), [POSTED, EARLIER, OLDEST][i])));
    const said = (...lines: string[]) => all(...lines).queued;
    for (const none of ['none', 'nothing', '—', 'none (all merged)']) expect(all(`Queued: ${none}`, 'Queued: PR-03')).toMatchObject({ queued: [], notes: [] });
    expect(said('Queued: PR-03', 'Queued: PR-07, PR-03', 'Queued: PR-07')).toEqual([{ name: '03', at: EARLIER }]);
    // Queued, taken off, and queued again: it waits since the second time.
    expect(said('Queued: PR-03', 'Queued: PR-07', 'Queued: PR-03')).toEqual([{ name: '03', at: POSTED }]);
    expect(said('Queued: PR-03 (2026-12-24T15:00:00Z)', 'Queued: PR-03')).toEqual([{ name: '03', at: '2026-12-24T15:00:00Z' }]);
  });

  it('what was read is kept for each session, from its newest update', () => {
    const read = (session: string, id: string, at: string) => `Read to: ${session} · ${id} · ${at}`;
    const posts = [
      post(run(`Dispatcher: ${NEXT}`, read(NEXT, 'c3', '2026-12-24T17:20:00Z'))),
      post(run(`Dispatcher: ${OLD}`, read(OLD, 'b2', '2026-12-24T13:50:00Z')), EARLIER),
      post(run(`Dispatcher: ${OLD}`, read(OLD, 'a1', '2026-12-24T08:50:00Z')), OLDEST),
    ];
    expect([...carriedIn(posts).readTo]).toEqual([
      [NEXT, { id: 'c3', at: '2026-12-24T17:20:00Z', posted: POSTED }],
      [OLD, { id: 'b2', at: '2026-12-24T13:50:00Z', posted: EARLIER }],
    ]);
    // `none` beside a session: it had read nothing typed there, which is not having read it all.
    // `none` alone is nobody's: a chat can post for a project that another one runs.
    const after = (readTo?: Closing['readTo']) => [...carriedIn([post(run(...closingLines({ ...EMPTY, readTo })))]).readTo];
    expect([after({ session: ME }), after()]).toEqual([[[ME, { posted: POSTED }]], []]);
  });
});

// Two sessions that each hold the project start the same rows.
describe('who runs the project', () => {
  const by = (session: string, ...more: string[]) => run(`Dispatcher: ${session}`, ...more);
  const theirs = { mine: false, session: NEXT, at: POSTED };
  type Over = { self?: string | null; state?: SessionBucket | null; takeOver?: string; now?: string };
  const who = (posts: Post[], { self = ME, state = 'working', takeOver, now = NOW }: Over = {}) =>
    whoRuns({ posts: read(posts), ...(self ? { self } : {}), sessions: state ? { [NEXT]: state, [THIRD]: state } : {}, takeOver, now });

  it.each<[string, Post[], object]>([
    ['nothing was ever posted', [], { mine: true }],
    ['the newest update is its own', [post(by(ME)), post(by(NEXT), '2026-12-24T09:00:00Z')], { mine: true }],
    ['it was handed to this one', [post(by(NEXT, `Successor: ${ME}`))], { mine: true }],
    ['this one handed it over', [post(by(ME, `Successor: ${NEXT}`))], theirs],
    ['another one posted since', [post(by(NEXT)), post(by(ME), '2026-12-24T09:00:00Z')], theirs],
    ['it was handed to this one, and a third has run it since', [post(by(THIRD)), post(by(NEXT, `Successor: ${ME}`), '2026-12-24T09:00:00Z')], { ...theirs, session: THIRD }],
    ['no update ever named this one', [post(by(NEXT))], theirs],
    ['the newest update names nobody', [post(by('<this session>')), post(by(NEXT), '2026-12-24T09:00:00Z')], { ...theirs, at: '2026-12-24T09:00:00Z' }],
    ['the newest update has no closing lines', [post('**/dispatch run**\n\nPR-03 merged.'), post(by(NEXT), '2026-12-24T09:00:00Z')], { ...theirs, at: '2026-12-24T09:00:00Z' }],
    ['only a progress update names one', [post(`**/dispatch progress**\n\nDispatcher: ${NEXT}`)], { mine: true }],
  ])('%s', (_what, posts, want) => {
    expect(who(posts)).toEqual(want);
  });

  it('a hand over and the first update after it are one answer, whichever is posted or listed first', () => {
    const [early, late] = ['2026-12-24T17:30:05Z', '2026-12-24T17:30:40Z'];
    for (const [handed, first] of [[early, late], [late, early]]) {
      const posts = [post(by(ME, `Successor: ${NEXT}`), handed), post(by(NEXT), first)];
      for (const listed of [posts, [...posts].reverse()]) expect(who(listed)).toEqual({ ...theirs, at: late });
    }
  });

  // A word typed on in the chat that handed it over is posted by that chat, or by nobody.
  it.each<[string, Post[], SessionBucket | null, object]>([
    ['is still there', [post(by(NEXT, `Successor: ${ME}`))], 'completed', { mine: true }],
    ['is gone', [post(by(NEXT, `Successor: ${ME}`))], 'gone', { mine: true, from: NEXT }],
    ['failed', [post(by(NEXT, `Successor: ${ME}`))], 'failed', { mine: true, from: NEXT }],
    ['nobody looked at', [post(by(NEXT, `Successor: ${ME}`))], null, { mine: true, unread: `whether ${NEXT}, which handed this over, is still there (get_session, into \`sessions\`; "gone" when there is none or it is archived)` }],
    ['named nobody as its dispatcher', [post(by('<this session>', `Successor: ${ME}`))], null, { mine: true }],
    ['is gone, and this one has posted since', [post(by(ME)), post(by(NEXT, `Successor: ${ME}`), '2026-12-24T09:00:00Z')], 'gone', { mine: true }],
  ])('it was handed to this one by a chat that %s', (_what, posts, state, want) => {
    expect(who(posts, { state })).toEqual(want);
  });

  it.each<[string, Over, object]>([
    ['it is at work', { state: 'working' }, theirs],
    ['it waits for the PM', { state: 'blocked' }, theirs],
    ['its turn is over', { state: 'completed' }, theirs],
    ['it is gone', { state: 'gone' }, { mine: true, from: NEXT }],
    ['it failed', { state: 'failed' }, { mine: true, from: NEXT }],
    ['it has posted nothing for two days', { now: '2026-12-26T17:31:00Z' }, { mine: true, from: NEXT }],
    ['it has posted nothing for a day', { now: '2026-12-25T17:31:00Z' }, theirs],
    ['the PM typed "take over" since its last update', { takeOver: '2026-12-24T17:45:00Z' }, { mine: true, from: NEXT }],
    ['the PM typed it before that update', { takeOver: '2026-12-24T17:15:00Z' }, theirs],
    ['nobody looked whether it is still there', { state: null }, { ...theirs, unread: expect.stringContaining(`whether ${NEXT} still runs this project`) }],
    ['this session does not know its own id', { self: null }, { ...theirs, unread: expect.stringContaining("this session's own id") }],
  ])('another session holds it, and %s', (_what, over, want) => {
    expect(who([post(by(NEXT))], over)).toEqual(want);
  });
});

describe('an update is refused', () => {
  const launched = '* PR-03 · CUL-9003 · session session_01Child · branch claude/fixture-go-pr03-12241705 · 2026-12-24T17:05:00Z · go';
  const made: Created = { session: CHILD, at: '2026-12-24T17:05:00Z', row: '03', issue: 'CUL-9003', branch: 'claude/fixture-go-pr03-12241705' };
  const refusals = (text: string, closing: Closing = EMPTY, over: Partial<Parameters<typeof validateStatusUpdate>[1]> = {}) => validateStatusUpdate(text, { now: NOW, closing, ...over });

  it('never as plan printed it, with its launches', () => {
    for (const c of [EMPTY, FULL]) expect(refusals(`\n${run(launched, '', ...closingLines(c))}\n`, c, { started: [made], made: [CHILD] })).toEqual([]);
  });

  it('that does not open as a run', () => {
    expect(refusals(`A run.\n\n${run(...closingLines(EMPTY))}`)).toEqual(['the first line is not **/dispatch run**']);
  });

  // The next dispatcher has only these lines: a row on `Queued:` starts, a session on `Successor:`
  // owns the project, a pause that is not there is no pause.
  describe.each(closingLines(FULL).map((full, i) => [full.slice(0, full.indexOf(':')), full, closingLines(EMPTY)[i]]))('for its %s: line', (key, full, empty) => {
    const with_ = (c: Closing, line: string, written: string[]) => refusals(run(...closingLines(c).flatMap((l) => (l === line ? written : [l]))), c);
    const not = (line: string) => [`${key}: is not the line plan printed ("${line}")`];
    it('left out', () => expect(with_(FULL, full, [])).toEqual([`no ${key}: line`]));
    it('left empty', () => expect(with_(FULL, full, [`${key}:`])).toEqual(not(full)));
    it('saying nothing where plan had something', () => expect(with_(FULL, full, [empty])).toEqual(not(full)));
    it('saying something where plan had nothing', () => expect(with_(EMPTY, empty, [full])).toEqual(not(empty)));
    it('with a word of its own beside it', () => expect(with_(EMPTY, empty, [`${empty} (nothing in flight)`])).toEqual(not(empty)));
  });

  it('that names nobody as its dispatcher, though plan printed the blank', () => {
    const blank = { ...EMPTY, dispatcher: '<this session>' };
    expect(refusals(run(...closingLines(blank)), blank)).toEqual([expect.stringMatching(/^Dispatcher: names no session\./)]);
  });

  it.each<[string, string, string[]?]>([
    ['a blank', '<the new session id>', [NEXT]],
    ['this session itself', ME, [NEXT, ME]],
    ['one this session never started', THIRD, [NEXT]],
    ['words beside the id', `${NEXT} (starting)`, [NEXT]],
  ])('that hands over to %s', (_what, to, sessions = []) => {
    expect(refusals(run(...closingLines({ ...EMPTY, successor: to })), EMPTY, { made: sessions })).toEqual([`Successor: "${to}" is no session started here`]);
    expect(refusals(run(...closingLines({ ...EMPTY, successor: NEXT })), EMPTY, { made: sessions })).toEqual([]);
    // With no record to say what was started here, a blank is still no session.
    if (to !== THIRD) expect(refusals(run(...closingLines({ ...EMPTY, successor: to })))).toHaveLength(1);
  });

  // Posted, such a line keeps its row taken for a session that is not there.
  it('that lists a launch of a session nothing here knows', () => {
    const text = run(launched, '', ...closingLines(EMPTY));
    expect(refusals(text, EMPTY, { known: [THIRD] })).toEqual([`the launch line for ${CHILD}: nothing here says that session was started (one that was goes into \`launches\` first)`]);
    for (const known of [[THIRD, CHILD], undefined]) expect(refusals(text, EMPTY, { known })).toEqual([]);
  });

  it('for a launch with a part missing, the second as well as the first', () => {
    const without = (part: string) => launched.replace(part, '').replace('* ', '');
    const lines = [' · session session_01Child', ' · branch claude/fixture-go-pr03-12241705', ' · 2026-12-24T17:05:00Z', ' · CUL-9003'].map(without);
    expect(refusals(run(launched, ...lines.map((l) => `* ${l}`), '', ...closingLines(EMPTY)))).toEqual([
      `a launch line with no session id: "${lines[0]}"`,
      `a launch line with no branch: "${lines[1]}"`,
      `a launch line with no UTC time: "${lines[2]}"`,
      `a launch line with no issue: "${lines[3]}"`,
    ]);
  });

  // The next session knows of a launch by its line alone.
  const says = (row: string, branch = made.branch) => `the launch line for ${CHILD} says ${row} on ${branch}, and it was started for`;
  it.each<[string, Partial<Created>, string, string[]]>([
    ['with no line for a session it started', {}, '', [`no launch line for ${CHILD}, started here at ${made.at} for PR-03`]],
    ['with no line for one it started for an issue', { row: undefined }, '', [`no launch line for ${CHILD}, started here at ${made.at} for CUL-9003`]],
    ['that gives it to another row', {}, launched.replace('PR-03', 'PR-05'), [`${says('PR-05')} PR-03 on ${made.branch}`]],
    ['that gives it another branch', {}, launched.replace('-pr03-', '-pr05-'), [`${says('PR-03', 'claude/fixture-go-pr05-12241705')} PR-03 on ${made.branch}`]],
    ['that gives it to another issue', { row: undefined }, launched.replace('PR-03 · CUL-9003', 'adhoc · CUL-9004'), [`${says('CUL-9004')} CUL-9003 on ${made.branch}`]],
    ['that gives it to another row, where no branch was named', { branch: undefined }, launched.replace('PR-03', 'PR-05'), [`${says('PR-05')} PR-03`]],
    ['never for a line that gives it either row of two', {}, launched.replace('PR-03', 'PR-02 + 03'), []],
  ])('%s', (_what, over, line, want) => {
    expect(refusals(run(line, '', ...closingLines(EMPTY)), EMPTY, { started: [{ ...made, ...over }] })).toEqual(want);
  });

  it('for a time ahead of the clock, by more than two clocks can differ', () => {
    const text = run(launched, '', ...closingLines(EMPTY));
    expect(refusals(text, EMPTY, { now: '2026-12-24T17:00:00Z' })).toEqual(['2026-12-24T17:05:00Z is ahead of the clock (2026-12-24T17:00:00Z)']);
    expect(refusals(text, EMPTY, { now: '2026-12-24T17:04:20Z' })).toEqual([]);
    expect(refusals(run('PR-03 merged at 2026-12-24T19:05Z.', '', ...closingLines(EMPTY)))).toEqual([`2026-12-24T19:05Z is ahead of the clock (${NOW})`]);
    // Not for a line plan printed: refused, no update could go out until that time had passed.
    const later = { ...FULL, pausedAt: '2026-12-24T20:30:00Z' };
    expect(refusals(run(...closingLines(later)), later)).toEqual([]);
  });

  it('while a message the PM typed is still to be settled', () => {
    expect(refusals(run(...closingLines(EMPTY)), EMPTY, { open: ['what "hold on, how is 03 doing?" means'] })).toEqual(['not settled: what "hold on, how is 03 doing?" means']);
  });
});

// A machine that is replaced keeps only what was posted.
describe('an update is due', () => {
  it.each<[string, Partial<Closing>, string[]]>([
    ['nothing new was said', {}, []],
    ['another session runs it', { dispatcher: NEXT }, ['Dispatcher']],
    ['a go was typed', { go: { ...GO, go: '0f8e2c1a-4444-4abc-8def-0123456789ab' } }, ['Go']],
    ['a pause was lifted', { pausedAt: undefined }, ['Paused']],
    ['a row was taken out', { out: [...FULL.out, { name: '08', at: NOW }] }, ['Left out']],
    ['a queued row started', { queued: FULL.queued.slice(1) }, ['Queued']],
    ['two of them at once', { pausedAt: undefined, queued: [] }, ['Paused', 'Queued']],
  ])('when %s', (_what, over, want) => {
    const mine = { ...FULL, successor: undefined };
    expect(due(post(run(...closingLines(mine))), { ...mine, ...over })).toEqual(want);
  });

  // The chat that handed the project over was told, right after, that one more was due.
  it('for its dispatcher only when the update that handed it over named nobody', () => {
    const handed = (to: string) => post(run(...closingLines({ ...EMPTY, successor: to })));
    expect(due(handed(NEXT), { ...EMPTY, dispatcher: NEXT })).toEqual([]);
    expect(due(handed(NEXT), EMPTY)).toEqual(['Dispatcher']); // taken back here
    expect(due(handed('<the new session id>'), EMPTY)).toEqual([]);
  });

  it('for what the PM said on a project with no update, and for nothing on one with nothing said', () => {
    expect(due(undefined, FULL)).toEqual(['Go', 'Paused', 'Left out', 'Queued']);
    expect(due(undefined, EMPTY)).toEqual([]);
    expect(due(post(run(`Dispatcher: ${ME}`)), EMPTY)).toEqual([]); // from before those lines
  });
});

describe('the check-in', () => {
  const wake = (alias: string, nextRunAt: string, more = {}) => ({ prompt: `/dispatch wake · ${alias} · check-in`, nextRunAt, ...more });

  it("is this project's next one in the routines, and never one that is off or gone by", () => {
    const triggers = [
      wake('Fixture go', '2026-12-25T13:41:00Z'),
      wake('Fixture go', '2026-12-24T19:30:00Z', { enabled: false }),
      wake('Fixture go', '2026-12-24T17:00:00Z'),
      wake('Another project', '2026-12-24T18:30:00Z'),
      wake('Fixture go', '2026-12-25T14:41:00+02:00'), // 12:41Z, and first
      { prompt: '/dispatch progress · Fixture go', nextRunAt: '2026-12-24T18:45:00Z' },
      { nextRunAt: '2026-12-24T18:50:00Z' },
    ];
    expect(checkInFrom(triggers, 'Fixture go', NOW)).toBe('2026-12-25T14:41:00+02:00');
    expect(checkInFrom(triggers.slice(1, 4), 'Fixture go', NOW)).toBeUndefined();
  });

  // One armed in the chat that ran the project before wakes that chat, so nobody looked here.
  it("is this session's own: another one's wakes another chat", () => {
    const theirs = wake('Fixture go', '2026-12-24T19:00:00Z', { session: OLD });
    const mine = wake('Fixture go', '2026-12-25T13:41:00Z', { session: ME });
    expect(checkInFrom([theirs, mine], 'Fixture go', NOW, ME)).toBe('2026-12-25T13:41:00Z');
    expect(checkInFrom([theirs], 'Fixture go', NOW, ME)).toBeUndefined();
    expect(checkInFrom([theirs, mine], 'Fixture go', NOW)).toBe('2026-12-24T19:00:00Z');
    expect(checkInFrom([wake('Fixture go', '2026-12-24T19:00:00Z')], 'Fixture go', NOW, ME)).toBe('2026-12-24T19:00:00Z');
  });

  it("the weekday update's own wake is asked for by its kind, and is no check-in", () => {
    const update = { prompt: '/dispatch wake · Fixture go · progress', nextRunAt: '2026-12-24T19:45:00Z' };
    expect(checkInFrom([update], 'Fixture go', NOW)).toBeUndefined();
    expect(checkInFrom([update, wake('Fixture go', '2026-12-24T19:00:00Z')], 'Fixture go', NOW, ME, 'progress')).toBe('2026-12-24T19:45:00Z');
  });
});

describe('memory against GitHub', () => {
  const BRANCH = 'claude/fixture-go-pr03-12241400';
  const LAUNCH = `* PR-03 · CUL-9003 · session ${CHILD} · branch ${BRANCH} · 2026-12-24T14:00:00Z · go`;
  const pr = (number: number, headRef: string, state: PrFact['state'], createdAt: string): PrFact => ({ number, title: 'x', state, headRef, createdAt });
  const check = (over: Partial<Parameters<typeof memoryCheck>[0]> = {}) =>
    memoryCheck({ slugs: ['fixture-go', 'fixture-go-a-longer-name'], updates: [run(LAUNCH, '', ...closingLines(EMPTY))], branches: [BRANCH], prs: [], mergedRows: new Map(), now: NOW, since: '2026-12-24T14:01:00Z', ...over });
  const ADHOC = 'claude/fixture-go-adhoc-12241500b';

  it.each<[string, Parameters<typeof check>[0], string[]]>([
    ['nothing, where the two agree', {}, []],
    ['a branch nobody recorded', { branches: [BRANCH, 'claude/fixture-go-pr05-12241500'] }, ['claude/fixture-go-pr05-12241500 has no launch line: a launch never recorded']],
    ['one with no row', { branches: [BRANCH, ADHOC] }, [`${ADHOC} has no launch line: a launch never recorded`]],
    ['one under the project\'s longer name, once', { branches: [BRANCH, 'claude/fixture-go-a-longer-name-pr05-12241500'], prs: [pr(905, 'claude/fixture-go-a-longer-name-pr05-12241500', 'open', '2026-12-20T09:00:00Z')] }, ['claude/fixture-go-a-longer-name-pr05-12241500 (#905, open) has no launch line: a launch never recorded']],
    ['one that merged since the oldest update read', { prs: [pr(905, 'claude/fixture-go-pr05-12241500', 'merged', '2026-12-24T15:30:00Z')] }, ['claude/fixture-go-pr05-12241500 (#905, merged) has no launch line: a launch never recorded']],
    ['none from before it, or of another project', { branches: [BRANCH, 'claude/other-pr05-12241500'], prs: [pr(804, 'claude/fixture-go-pr04-12201500', 'merged', '2026-12-20T15:30:00Z')] }, []],
    ['a launch with no session', { updates: [run(LAUNCH.replace(` · session ${CHILD}`, ''))] }, ['the launch of PR-03 (2026-12-24T14:00:00Z) names no session']],
    ["a launch on another row's branch", { updates: [run(LAUNCH.replace('PR-03', 'PR-07'))] }, [`the launch line says PR-07, its branch ${BRANCH} says PR-03`]],
    ['no such thing for a row that ships two', { updates: [run(LAUNCH.replace('PR-03', 'PR-03 + 04'))] }, []],
    ['a branch that never reached the remote', { branches: [] }, [`PR-03's branch ${BRANCH} is not on the remote, 4h after its launch`]],
    ['not one launched an hour ago', { branches: [], now: '2026-12-24T15:30:00Z' }, []],
    ['a queued row that merged', { updates: [run(LAUNCH, '', `Queued: ${linked('PR-05')} (2026-12-24T13:00:00Z), PR-06`)], mergedRows: new Map([['05', 905], ['03', 903]]) }, ['Queued: still names PR-05, merged as #905']],
    ['a check-in nobody armed', { updates: [run(LAUNCH, '', 'Check-in: 2026-12-26T18:00:00Z')] }, ['Check-in: 2026-12-26T18:00:00Z is more than a day ahead, so it was composed, not read']],
    ["not tomorrow's", { updates: [run(LAUNCH, '', 'Check-in: 2026-12-25T19:00:00Z')] }, []],
  ])('names %s', (_what, over, want) => {
    expect(check(over)).toEqual(want);
  });
});

describe('the PR-body guard', () => {
  // GitHub's merge closes every issue a PR names, in capitals or not.
  it('breaks every issue id but the ones the PR finishes', () => {
    const text = 'Reply "close CUL-9001" or "add cul-9002". Ships CUL-9003, on claude/cul-9003-x after claude/cul-9004-x.';
    expect(prSafe(text, ['CUL-9003'])).toBe('Reply "close CUL\u20119001" or "add cul\u20119002". Ships CUL-9003, on claude/cul-9003-x after claude/cul\u20119004-x.');
  });
});

// CUL-3367 R2: a note at the end of the run, which stops nothing. At 150K, printed first, it
// refused a typed go.
describe('the hand over', () => {
  const at = (tokens: number | undefined) => handoffLines(tokens, 'Fixture go: a project', 'Fixture go', FULL);

  it('says nothing under 400K', () => {
    for (const n of [40_000, 160_000, 399_999]) expect(at(n)).toEqual([]);
  });

  it('past it, asks for the run to be finished first, then carries every closing line over', () => {
    const lines = at(400_000);
    expect(lines[0]).toBe('Hand over after this run: this session holds 400000 tokens, past 400000. Finish everything above first, launches and the status update included. Then:');
    expect(lines[1]).toBe("  1. create_session in this session's environment, prompt `/dispatch Fixture go: a project`.");
    expect(lines.slice(3, 12).map((l) => l.trim())).toEqual(closingLines({ ...FULL, successor: '<the new session id>' }));
    expect(lines.slice(12)).toEqual([
      "  3. Delete this session's `/dispatch progress · Fixture go` trigger; the successor arms its own.",
      '  4. Tell the PM in one line that Fixture go carries on in the new session, that a go, a skip, a pause, an apply and a merge are typed there from now on, and to leave this chat open until the rows it started have landed: they report here. Then stop. Step 0 forwards every later wake.',
    ]);
  });

  it('a size nobody read says so and holds nothing', () => {
    for (const n of [undefined, Number.NaN]) expect(at(n)).toEqual(['Size: not read, and it holds nothing.']);
  });
});
