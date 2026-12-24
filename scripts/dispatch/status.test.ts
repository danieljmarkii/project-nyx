// The dispatcher's memory (CUL-1615): validation on write, memory against GitHub, the
// check-in read from the routines, the hand off, and the closing-keyword guard. The command
// line around it is driven in cli.test.ts.

import * as F from './fixtures/facts-2026-10-05.ts';
import type { Pointer } from './go.ts';
import {
  checkInFrom,
  closingLines,
  HANDOFF_TOKENS,
  handoffLines,
  issueIdsIn,
  launchLine,
  memoryCheck,
  parseLaunchLines,
  pausePosted,
  prSafe,
  runUpdates,
  validateStatusUpdate,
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
// is `Go:` here.
const EV3_2327 = `**/dispatch run**

Launched (picked by the PM, "go D"):
* PR-23a · CUL-1538 · session \`session_01CWitFkFQJxcGLkLSLicDW2\` · branch \`claude/engines-v3-pr23a-10052327\` · 2026-10-05T23:27:10Z · picked

Dispatcher: session_01N9FibkqxecwHsngMkwkxaZ
Teach: PR-27b
Check-in: 2026-10-06T00:13:00Z
Go: none
Queued: none`;

const OOB_MERGED = new Set(['27b', '27c', '28', '39b', '39c', '53']);

describe('validation on write', () => {
  it('passes a well-formed update', () => {
    expect(validateStatusUpdate(EV3_2327, { now: '2026-10-05T23:27:41Z', mergedRows: new Set() })).toEqual([]);
  });

  it('refuses one with a closing line missing, and reads no old Auto: line', () => {
    expect(validateStatusUpdate(OOB_1233, { now: '2026-10-05T12:33:18Z', mergedRows: OOB_MERGED })).toEqual(['no Go: line', 'no Queued: line']);
  });

  it('refuses a Queued: row that has merged', () => {
    const queued = EV3_2327.replace('Queued: none', 'Queued: PR-27b, PR-31');
    expect(validateStatusUpdate(queued, { now: '2026-10-05T23:27:41Z', mergedRows: OOB_MERGED })).toEqual(['Queued: names PR-27b, which has merged']);
  });

  // CUL-3367 R6: the pointer is what a later dispatcher starts rows from, so the update carries
  // the one this run proved, or none, and never one a session wrote by hand.
  it('takes only the Go: line this run printed', () => {
    const now = '2026-10-05T23:27:41Z';
    const withGo = EV3_2327.replace('Go: none', GO_LINE);
    expect(validateStatusUpdate(withGo, { now, mergedRows: new Set(), go: GO })).toEqual([]);
    expect(validateStatusUpdate(withGo, { now, mergedRows: new Set() })).toEqual(['Go: is not the line plan printed ("Go: none")']);
    expect(validateStatusUpdate(EV3_2327, { now, mergedRows: new Set(), go: GO })).toEqual([`Go: is not the line plan printed ("${GO_LINE}")`]);
    const other = withGo.replace('-2222-', '-3333-');
    expect(validateStatusUpdate(other, { now, mergedRows: new Set(), go: GO })).toEqual([`Go: is not the line plan printed ("${GO_LINE}")`]);
  });

  it('refuses a launch line with no session id or branch', () => {
    const bad = EV3_2327.replace(' · session `session_01CWitFkFQJxcGLkLSLicDW2`', '').replace(' · branch `claude/engines-v3-pr23a-10052327`', '');
    expect(validateStatusUpdate(bad, { now: '2026-10-05T23:27:41Z', mergedRows: new Set() })).toEqual([
      'a launch line with no session id: "PR-23a · CUL-1538 · 2026-10-05T23:27:10Z · picked"',
      'a launch line with no branch: "PR-23a · CUL-1538 · 2026-10-05T23:27:10Z · picked"',
    ]);
  });

  it('refuses a timestamp ahead of the clock, but not the check-in', () => {
    expect(validateStatusUpdate(EV3_2327, { now: '2026-10-05T23:20:00Z', mergedRows: new Set() })).toEqual([
      '2026-10-05T23:27:10Z is ahead of the clock (2026-10-05T23:20:00Z)',
    ]);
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

  it('writes all five lines, and a launch line that parses back whole', () => {
    expect(closingLines({ dispatcher: 's1', queued: ['31'] })).toEqual(['Dispatcher: s1', 'Teach: none', 'Check-in: none', 'Go: none', 'Queued: PR-31']);
    expect(closingLines({ dispatcher: 's1', successor: 's2', teach: '27b', checkIn: '2026-10-06T00:13:00Z', go: GO, queued: [] })).toEqual([
      'Dispatcher: s1', 'Successor: s2', 'Teach: PR-27b', 'Check-in: 2026-10-06T00:13:00Z', GO_LINE, 'Queued: none',
    ]);
    const l = { project: 'Engines v3', row: '23a', issue: 'CUL-1538', session: 'session_1', branch: 'claude/engines-v3-pr23a-10052327', at: '2026-10-05T23:27:10Z', how: 'picked' as const };
    expect(parseLaunchLines(launchLine(l))[0]).toMatchObject({ row: '23a', issue: 'CUL-1538', session: 'session_1', branch: l.branch, at: l.at, how: 'picked' });
    expect(parseLaunchLines(launchLine({ ...l, how: 'go' }))[0].how).toBe('go');
    // One from before R6 still reads.
    expect(parseLaunchLines(launchLine(l).replace(/picked$/, 'auto'))[0].how).toBe('auto');
  });
});

// `/dispatch pause <project>` is typed in whichever session the PM is in, and reaches the
// dispatcher as a status update.
describe('the updates, by their first line', () => {
  const pause = (at: string) => `**/dispatch pause** · Engines v3 · ${at}\n\nTyped by the PM.`;
  it('a run is a run, and a pause is the newest one posted', () => {
    const updates = [pause('2026-10-05T18:00:00Z'), EV3_2327, pause('2026-10-05T21:00:00Z'), '**/dispatch progress**\n\nTwo merged.', `Quoting \`**/dispatch pause** · x · 2026-10-05T23:00:00Z\``];
    expect(runUpdates(updates)).toEqual([EV3_2327]);
    expect(pausePosted(updates, '2026-10-06T00:00:00Z')).toBe('2026-10-05T21:00:00Z');
    expect(pausePosted([EV3_2327], '2026-10-06T00:00:00Z')).toBeUndefined();
  });
  it('a pause that names no time counts as posted now', () => {
    expect(pausePosted(['**/dispatch pause** · Engines v3'], '2026-10-06T00:00:00Z')).toBe('2026-10-06T00:00:00Z');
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
describe('the hand off', () => {
  const closing = { dispatcher: 'session_01Old', go: GO, queued: ['31'] };
  const due = (tokens: number | undefined) => handoffLines(tokens, 'Engines v3: the record that reads itself', 'Engines v3', closing);

  it('says nothing under 400K, 160K included', () => {
    expect(HANDOFF_TOKENS).toBe(400_000);
    for (const n of [40_000, 160_000, HANDOFF_TOKENS - 1]) expect(due(n)).toEqual([]);
  });

  it('past it, asks for the run to be finished first, then carries every closing line over', () => {
    const r = due(587_000).join('\n');
    expect(r).toMatch(/^Hand over after this run: this session holds 587000 tokens, past 400000\. Finish everything above first, launches and the status update included\./);
    expect(r).toContain('create_session in this session\'s environment, prompt `/dispatch Engines v3: the record that reads itself`');
    expect(r).toContain('Dispatcher: session_01Old\n       Successor: <the new session id>');
    expect(r).toContain(GO_LINE);
    expect(r).toContain('Queued: PR-31');
    expect(r).toContain('Delete this session\'s `/dispatch progress · Engines v3` trigger');
    expect(r).not.toMatch(/REFUSED/);
    expect(due(HANDOFF_TOKENS)).not.toEqual([]);
  });

  it('a size that was not read says so and holds nothing', () => {
    expect(due(undefined)).toEqual(['Size: not read, and it holds nothing.']);
    expect(due(Number.NaN)).toEqual(['Size: not read, and it holds nothing.']);
  });
});
