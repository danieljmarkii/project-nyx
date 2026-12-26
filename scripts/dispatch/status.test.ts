// The dispatcher's memory (CUL-1615): validation on write, memory against GitHub, the
// check-in read from the routines, the pause and the hand over the updates carry, and the
// closing-keyword guard. The command line around it is driven in cli.test.ts.

import * as F from './fixtures/facts-2026-10-05.ts';
import { parseGoLine, type Pointer } from './go.ts';
import {
  checkInFrom,
  closingLine,
  closingLines,
  HANDOFF_TOKENS,
  handoffLines,
  issueIdsIn,
  launchLine,
  memoryCheck,
  movedTo,
  parseLaunchLines,
  pausePosted,
  postsOf,
  prSafe,
  rowsOf,
  runPosts,
  validateStatusUpdate,
  type Closing,
  type Paused,
  type RawPost,
} from './status.ts';

const GO: Pointer = { session: 'session_01Dispatcher', offer: '0f8e2c1a-1111-4abc-8def-0123456789ab', go: '0f8e2c1a-2222-4abc-8def-0123456789ab' };
const GO_LINE = `Go: ${GO.session} · offer ${GO.offer} · go ${GO.go}`;

// Out of beta's update of 2026-10-05T12:33Z, verbatim (c5fd863e), trimmed to its lines. It
// predates the `Go:` line, and its `Auto:` line is read by nothing now (CUL-3367 R6).
const OOB_1233 = `**/dispatch run**

**Merged: PR-53 (#1070)**, squash c63fa2d at 2026-10-05T12:24Z.

Dispatcher: session_01KnnV8nzUjoUeJcPNus9FFX
Teach: none in flight (PR-53 delivered)
Check-in: none armed (nothing in flight)
Auto: PR-27b, PR-27c, PR-28, PR-39b, PR-39c
Dismissed: e · PR-23 · e · PR-26`;

// Engines v3's of 2026-10-05T23:27Z (6dc48e5c): a well-formed launch line. Its `Auto:` line
// is `Go:` here, and the two lines CUL-3367 added follow it.
const EV3_2327 = `**/dispatch run**

Launched (picked by the PM, "go D"):
* PR-23a · CUL-1538 · session \`session_01CWitFkFQJxcGLkLSLicDW2\` · branch \`claude/engines-v3-pr23a-10052327\` · 2026-10-05T23:27:10Z · picked

Dispatcher: session_01N9FibkqxecwHsngMkwkxaZ
Teach: PR-27b
Check-in: 2026-10-06T00:13:00Z
Go: none
Paused: none
Left out: none
Queued: none`;
// What `plan` worked out for that run, and a pause typed two hours before it.
const EV3: Closing = { dispatcher: 'session_01N9FibkqxecwHsngMkwkxaZ', teach: '27b', checkIn: '2026-10-06T00:13:00Z', leftOut: [], queued: [] };
const PAUSED = '2026-10-05T21:00:00Z';

const OOB_MERGED = new Set(['27b', '27c', '28', '39b', '39c', '53']);

const refusals = (text: string, closing: Partial<Closing> = {}, over: { now?: string; merged?: Set<string> } = {}) =>
  validateStatusUpdate(text, { now: over.now ?? '2026-10-05T23:27:41Z', mergedRows: over.merged ?? new Set(), closing: { ...EV3, ...closing } });

describe('validation on write', () => {
  it('passes a well-formed update', () => {
    expect(refusals(EV3_2327)).toEqual([]);
  });

  it('refuses what is no run update', () => {
    expect(refusals(EV3_2327.replace('**/dispatch run**', 'A **/dispatch run**'))).toEqual(['the first line is not **/dispatch run**']);
  });

  it('refuses one with a closing line missing, and reads no old Auto: line', () => {
    const oob = refusals(OOB_1233, { dispatcher: 'session_01KnnV8nzUjoUeJcPNus9FFX' }, { now: '2026-10-05T12:33:18Z', merged: OOB_MERGED });
    expect(oob).toEqual(['no Go: line', 'no Paused: line', 'no Left out: line', 'no Queued: line']);
    for (const key of ['Dispatcher', 'Teach', 'Check-in', 'Go', 'Paused', 'Left out', 'Queued'])
      expect(refusals(EV3_2327.replace(new RegExp(`^${key}: .*$`, 'm'), ''))).toEqual([`no ${key}: line`]);
  });

  it('refuses a Queued: row that has merged', () => {
    expect(refusals(EV3_2327.replace('Queued: none', 'Queued: PR-27b, PR-31'), { queued: ['27b', '31'] }, { merged: OOB_MERGED })).toEqual(['Queued: names PR-27b, which has merged']);
  });

  // CUL-3367 R6: the next dispatcher has only these lines to say who runs the project, which go
  // stands, what stops it and which rows stay out, so a session writes none of them itself.
  it.each<[string, Partial<Closing>, string, string]>([
    ['another session as the dispatcher', {}, 'Dispatcher: session_01Other', 'Dispatcher: session_01N9FibkqxecwHsngMkwkxaZ'],
    ['a go this run did not prove', {}, GO_LINE, 'Go: none'],
    ['no go where it proved one', { go: GO }, 'Go: none', GO_LINE],
    ['another go than the one it proved', { go: GO }, GO_LINE.replace('-2222-', '-3333-'), GO_LINE],
    ['no pause where one stands', { pausedAt: PAUSED }, 'Paused: none', `Paused: ${PAUSED}`],
    ['a pause nobody typed', {}, `Paused: ${PAUSED}`, 'Paused: none'],
    ['an earlier pause than the one that stands', { pausedAt: PAUSED }, 'Paused: 2026-10-05T18:00:00Z', `Paused: ${PAUSED}`],
    ['no row where the PM took two out', { leftOut: ['10', '12'] }, 'Left out: none', 'Left out: PR-10, PR-12'],
    ['one row where the PM took two out', { leftOut: ['10', '12'] }, 'Left out: PR-12', 'Left out: PR-10, PR-12'],
    ['a row nobody took out', {}, 'Left out: PR-10', 'Left out: none'],
  ])('refuses %s, and takes the line this run printed', (_what, closing, written, printed) => {
    const key = printed.slice(0, printed.indexOf(':'));
    const ending = (line: string) => EV3_2327.replace(new RegExp(`^${key}: .*$`, 'm'), line);
    expect(refusals(ending(written), closing)).toEqual([`${key}: is not the line plan printed ("${printed}")`]);
    expect(refusals(ending(printed), closing)).toEqual([]);
  });

  it('refuses a launch line with no session id, branch or time', () => {
    const [session, branch, time] = [' · session `session_01CWitFkFQJxcGLkLSLicDW2`', ' · branch `claude/engines-v3-pr23a-10052327`', ' · 2026-10-05T23:27:10Z'];
    expect(refusals(EV3_2327.replace(session, '').replace(branch, ''))).toEqual([
      'a launch line with no session id: "PR-23a · CUL-1538 · 2026-10-05T23:27:10Z · picked"',
      'a launch line with no branch: "PR-23a · CUL-1538 · 2026-10-05T23:27:10Z · picked"',
    ]);
    expect(refusals(EV3_2327.replace(session, '').replace(time, ''))).toEqual([
      'a launch line with no session id: "PR-23a · CUL-1538 · branch claude/engines-v3-pr23a-10052327 · picked"',
      'a launch line with no UTC time: "PR-23a · CUL-1538 · branch claude/engines-v3-pr23a-10052327 · picked"',
    ]);
  });

  it('refuses a timestamp ahead of the clock, but not the check-in', () => {
    expect(refusals(EV3_2327, {}, { now: '2026-10-05T23:20:00Z' })).toEqual(['2026-10-05T23:27:10Z is ahead of the clock (2026-10-05T23:20:00Z)']);
    // Two clocks a minute apart are one clock.
    expect(refusals(EV3_2327, {}, { now: '2026-10-05T23:26:20Z' })).toEqual([]);
  });

  it('refuses a check-in that is neither a time nor none', () => {
    const checkIn = (said: string) => refusals(EV3_2327.replace('2026-10-06T00:13:00Z', said));
    expect(checkIn('tomorrow at 07:41')).toEqual(['Check-in: is neither a UTC time nor none: "tomorrow at 07:41"']);
    for (const fine of ['none', 'none armed (nothing in flight)', '2026-10-06T00:13Z']) expect(checkIn(fine)).toEqual([]);
  });
});

describe('closing lines, written from facts', () => {
  it('reads the check-in from the routines, never from memory', () => {
    const triggers = [
      { prompt: '/dispatch wake · Engines v3 · check-in', nextRunAt: '2026-10-06T00:13:00Z' },
      { prompt: '/dispatch wake · Out of beta · check-in', nextRunAt: '2026-10-05T23:50:00Z' },
      { prompt: '/dispatch wake · Engines v3 · check-in', nextRunAt: '2026-10-05T22:00:00Z' }, // already fired
    ];
    expect(checkInFrom(triggers, 'Engines v3', '2026-10-05T23:27:41Z')).toBe('2026-10-06T00:13:00Z');
    expect(checkInFrom([], 'Engines v3', '2026-10-05T23:27:41Z')).toBeUndefined();
  });

  const WHOLE = { dispatcher: 'session_01Old', successor: 'session_01Next', teach: '27b', checkIn: '2026-10-06T00:13:00Z', go: GO, pausedAt: PAUSED, leftOut: ['10', '12'], queued: ['31', '33a'] };

  it('writes every line, `none` where there is nothing', () => {
    expect(closingLines({ dispatcher: 's1', leftOut: [], queued: [] })).toEqual(['Dispatcher: s1', 'Teach: none', 'Check-in: none', 'Go: none', 'Paused: none', 'Left out: none', 'Queued: none']);
    expect(closingLines(WHOLE)).toEqual([
      'Dispatcher: session_01Old', 'Successor: session_01Next', 'Teach: PR-27b', 'Check-in: 2026-10-06T00:13:00Z',
      GO_LINE, `Paused: ${PAUSED}`, 'Left out: PR-10, PR-12', 'Queued: PR-31, PR-33a',
    ]);
  });

  // The go was carried from run to run and the pause was not, so a project the PM had paused
  // started again in the next session.
  it('the next dispatcher reads each of them back from one posted update', () => {
    const text = `**/dispatch run**\n\n${closingLines(WHOLE).join('\n')}`;
    expect(refusals(text, WHOLE)).toEqual([]);
    expect(movedTo(postsOf([text]), WHOLE.dispatcher)).toEqual({ session: WHOLE.successor });
    expect(parseGoLine(closingLine(text, 'Go'))).toEqual(GO);
    expect(pausePosted(postsOf([text]))).toEqual({ at: PAUSED });
    expect(['Teach', 'Left out', 'Queued'].map((key) => rowsOf(closingLine(text, key)))).toEqual([['27b'], WHOLE.leftOut, WHOLE.queued]);
    expect(closingLine(text, 'Check-in')).toBe(WHOLE.checkIn);
  });

  it('writes a launch line that parses back whole', () => {
    const l = { project: 'Engines v3', row: '23a', issue: 'CUL-1538', session: 'session_1', branch: 'claude/engines-v3-pr23a-10052327', at: '2026-10-05T23:27:10Z', how: 'picked' as const };
    expect(parseLaunchLines(launchLine(l))[0]).toMatchObject({ row: '23a', issue: 'CUL-1538', session: 'session_1', branch: l.branch, at: l.at, how: 'picked' });
    expect(parseLaunchLines(launchLine({ ...l, how: 'go' }))[0].how).toBe('go');
    // One from before R6 still reads.
    expect(parseLaunchLines(launchLine(l).replace(/picked$/, 'auto'))[0].how).toBe('auto');
  });
});

describe('the posted updates', () => {
  const PROGRESS = '**/dispatch progress**\n\nTwo merged.';
  const pause = (at: string) => `**/dispatch pause** · Engines v3 · ${at}\n\nTyped by the PM.`;
  const run = (...lines: string[]) => ['**/dispatch run** · 2026-10-05T23:00:00Z', '', ...lines].join('\n');

  it('come newest first by Linear\'s own time, or as given where one has none', () => {
    const post = (createdAt: string) => ({ body: `posted ${createdAt}`, createdAt });
    // As text, `21:00:00Z` sorts after `21:00:00.500Z`.
    const [noon, nine, later] = ['2026-10-05T12:00:00Z', '2026-10-05T21:00:00Z', '2026-10-05T21:00:00.500Z'].map(post);
    expect(postsOf([noon, nine, later])).toEqual([later, nine, noon].map((p) => ({ body: p.body, at: p.createdAt })));
    expect(postsOf([noon, later, { body: 'undated' }, 'a string']).map((p) => p.body)).toEqual([noon.body, later.body, 'undated', 'a string']);
  });

  it('are a run by their first line, and by nothing they quote', () => {
    const spaced = `\n${EV3_2327}`;
    expect(runPosts(postsOf([pause(PAUSED), EV3_2327, PROGRESS, 'Quoting `**/dispatch run**`', spaced])).map((p) => p.body)).toEqual([EV3_2327, spaced]);
  });

  // `/dispatch pause <project>` is typed in whichever session the PM is in, and reaches the
  // dispatcher as an update. A run's closing lines carry it on, so it outlives the 14 days read.
  it.each<[string, RawPost[], Paused]>([
    ['nobody paused it', [EV3_2327, PROGRESS, `Quoting \`${pause(PAUSED)}\``], {}],
    ['the newest of two counts', [pause('2026-10-05T18:00:00Z'), EV3_2327, pause(PAUSED)], { at: PAUSED }],
    // 10 of 105 real run updates write their time this way. Read as "now", no go could lift it.
    ['a time with a space, no seconds and "UTC"', [pause('2026-10-05 21:00 UTC')], { at: PAUSED }],
    ['a time with a fraction of a second', [pause('2026-10-05T21:00:00.250Z')], { at: PAUSED }],
    // Cut to its minute, a pause typed seconds after a go would stand before it.
    ['a time with its seconds', [pause('2026-10-05T21:00:07Z')], { at: '2026-10-05T21:00:07Z' }],
    ['an update that opens with a blank line', [`\n${pause(PAUSED)}`], { at: PAUSED }],
    // Chicago's clock with a Z on it puts a pause five hours before the go it stops.
    ['Linear\'s time stands over the one typed', [{ body: pause('2026-10-05T16:00:00Z'), createdAt: '2026-10-05T21:00:04.120Z' }], { at: '2026-10-05T21:00:04.120Z' }],
    ['a time nobody can read is said, and never guessed', [pause('around noon')], { unreadable: '**/dispatch pause** · Engines v3 · around noon' }],
    ['and is said beside one that reads', [pause('around noon'), pause(PAUSED)], { at: PAUSED, unreadable: '**/dispatch pause** · Engines v3 · around noon' }],
    ['one the newest run carries', [run('Go: none', `Paused: ${PAUSED}`)], { at: PAUSED }],
    // Dated by the run, it would outlast a go typed in between.
    ['a carried one keeps its own time', [{ body: run(`Paused: ${PAUSED}`), createdAt: '2026-10-05T23:00:09Z' }], { at: PAUSED }],
    ['a newer one, posted since that run', [pause(PAUSED), run('Paused: 2026-10-05T18:00:00Z')], { at: PAUSED }],
    ['one a run carried and a newer run lifted', [run('Paused: none'), run(`Paused: ${PAUSED}`)], {}],
    ['one carried past a run from before the line', [run('Go: none'), run(`Paused: ${PAUSED}`)], { at: PAUSED }],
    ['one carried with no time', [run('Paused: since lunch')], { unreadable: 'since lunch' }],
  ])('the pause: %s', (_what, updates, want) => {
    expect(pausePosted(postsOf(updates))).toEqual(want);
  });

  // Both sessions of a hand over printed "Start now", so the old one and the new one could
  // start the same rows.
  const ME = 'session_01Me';
  const mine = run(`Dispatcher: ${ME}`);
  it.each<[string, RawPost[], ReturnType<typeof movedTo>]>([
    ['this session handed it over', [run(`Dispatcher: ${ME}`, 'Successor: session_01Next')], { session: 'session_01Next', at: '2026-10-05T23:00:00Z' }],
    ['another one took over', [`\n${run('Dispatcher: session_01Next')}`, mine], { session: 'session_01Next', at: '2026-10-05T23:00:00Z' }],
    ['dated by Linear, not by its words', [{ body: mine, createdAt: '2026-10-05T22:00:00Z' }, { body: run('Dispatcher: session_01Next'), createdAt: '2026-10-05T23:04:09Z' }], { session: 'session_01Next', at: '2026-10-05T23:04:09Z' }],
    ['with no time anywhere', ['**/dispatch run**\n\nDispatcher: session_01Next', mine], { session: 'session_01Next' }],
    ['this one still runs it', [mine, run('Dispatcher: session_01Old')], undefined],
    ['it came back to this one', [run('Dispatcher: session_01Next', `Successor: ${ME}`), mine], undefined],
    ['no update ever named this one', [run('Dispatcher: session_01Next')], undefined],
    ['the newest names nobody', [run('Dispatcher: <this session>'), mine], undefined],
    ['nothing but progress was posted', [`${PROGRESS}\n\nDispatcher: session_01Next`, PROGRESS], undefined],
  ])('who runs the project now: %s', (_what, updates, want) => {
    expect(movedTo(postsOf(updates), ME)).toEqual(want);
  });
  it('tells a session that does not know its own id nothing', () => {
    expect(movedTo(postsOf([run('Dispatcher: session_01Next'), run('Go: none')]), undefined)).toBeUndefined();
  });
});

describe('memory against GitHub', () => {
  it('names a launch never recorded and a queued row that merged', () => {
    const out = memoryCheck({
      slugs: ['out-of-beta', 'out-of-beta-noticed-design-v2-history-v2-the-trial-screen'],
      updates: [`${OOB_1233}\nQueued: PR-27b, PR-28, PR-31`],
      branches: [],
      prs: [F.PR_1064],
      mergedRows: new Map([['27b', 1053], ['28', 1054]]),
      now: '2026-10-05T12:35:00Z',
      since: '2026-10-05T12:33:18Z',
    });
    expect(out).toEqual([
      'claude/out-of-beta-noticed-design-v2-history-v2-the-trial-screen-pr60-10042110 (#1064, open) has no launch line: a launch never recorded',
      'Queued: still names PR-27b, merged as #1053',
      'Queued: still names PR-28, merged as #1054',
    ]);
  });

  it('agrees when the record and GitHub agree', () => {
    expect(
      memoryCheck({ slugs: ['engines-v3'], updates: [EV3_2327], branches: ['claude/engines-v3-pr23a-10052327'], prs: [], mergedRows: new Map(), now: '2026-10-05T23:40:00Z', since: '2026-10-05T23:27:41Z' }),
    ).toEqual([]);
  });

  it('a launch whose branch never reached the remote is named after two hours', () => {
    const out = memoryCheck({ slugs: ['engines-v3'], updates: [EV3_2327], branches: [], prs: [], mergedRows: new Map(), now: '2026-10-06T02:00:00Z', since: '2026-10-05T23:27:41Z' });
    expect(out).toEqual(['PR-23a\'s branch claude/engines-v3-pr23a-10052327 is not on the remote, 2h after its launch']);
  });
});

describe('the PR-body guard', () => {
  it('breaks every issue id but the ones the PR finishes', () => {
    const text = 'Reply "close CUL-1247" or "add CUL-1608". Ships CUL-1615.';
    expect(issueIdsIn(text)).toEqual(['CUL-1247', 'CUL-1608', 'CUL-1615']);
    const safe = prSafe(text, ['CUL-1615']);
    expect(issueIdsIn(safe)).toEqual(['CUL-1615']);
    expect(safe).toContain('close CUL\u20111247');
  });
});

// CUL-3367 R2, which replaces D9 (CUL-2869). At 150K the check ran first and refused: on
// 2026-12-24 a typed go bought a replacement session and no launch. Now it is a note at the
// end of the run, at the size it was before, and nothing it says stops anything.
describe('the hand over', () => {
  const closing: Closing = { dispatcher: 'session_01Old', go: GO, pausedAt: PAUSED, leftOut: ['10'], queued: ['31'] };
  const due = (tokens: number | undefined) => handoffLines(tokens, 'Engines v3: the record that reads itself', 'Engines v3', closing);

  it('says nothing under 400K, 160K included', () => {
    expect(HANDOFF_TOKENS).toBe(400_000);
    for (const n of [40_000, 160_000, HANDOFF_TOKENS - 1]) expect(due(n)).toEqual([]);
  });

  it('past it, asks for the run to be finished first, then carries every closing line over', () => {
    expect(due(587_000)).toEqual([
      'Hand over after this run: this session holds 587000 tokens, past 400000. Finish everything above first, launches and the status update included. Then:',
      '  1. create_session in this session\'s environment, prompt `/dispatch Engines v3: the record that reads itself`.',
      '  2. Post one **/dispatch run** status update ending in these lines, the new id filled in (check-update first):',
      '       Dispatcher: session_01Old',
      '       Successor: <the new session id>',
      '       Teach: none',
      '       Check-in: none',
      `       ${GO_LINE}`,
      `       Paused: ${PAUSED}`,
      '       Left out: PR-10',
      '       Queued: PR-31',
      '  3. Delete this session\'s `/dispatch progress · Engines v3` trigger; the successor arms its own.',
      '  4. Stop. Step 0 forwards every later wake to the successor.',
    ]);
    expect(due(HANDOFF_TOKENS)).toHaveLength(13);
  });

  it('a size that was not read says so and holds nothing', () => {
    expect(due(undefined)).toEqual(['Size: not read, and it holds nothing.']);
    expect(due(Number.NaN)).toEqual(['Size: not read, and it holds nothing.']);
  });
});
