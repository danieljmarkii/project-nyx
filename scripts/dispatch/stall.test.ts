// A green, mergeable PR whose child sits idle (CUL-1623), replayed on #1084's facts.

import * as F from './fixtures/stall-1084.ts';
import { checksOf, findStalls, movesOf, noteText, STALL_GRACE_MIN, type StallInput, type Wake } from './stall.ts';

const base = (over: Partial<StallInput>): StallInput => ({
  now: '2026-10-06T18:53:00Z',
  alias: F.ALIAS,
  launches: [F.LAUNCH],
  prs: [F.pr1084(checksOf(F.RUNS_FINAL))],
  sessions: { [F.SESSION]: 'review_ready' },
  parked: [],
  wakes: [],
  notes: [],
  ...over,
});

describe('reading a head commit\'s checks', () => {
  it('migration-numbers alone is not green: the required checks have not reported (#1084 at 17:28Z)', () => {
    expect(checksOf(F.RUNS_AT_1728)).toEqual({ state: 'pending' });
  });

  it('a queued run is pending', () => {
    const runs = [...F.RUNS_FINAL.slice(1), { name: 'App (typecheck + jest)', status: 'queued', conclusion: null, completed_at: null }];
    expect(checksOf(runs).state).toBe('pending');
  });

  it('green once every required check reports, done at the LAST completion', () => {
    expect(checksOf(F.RUNS_FINAL)).toEqual({ state: 'success', doneAt: '2026-10-06T17:37:37Z' });
  });

  it('a completed run with no readable completion time leaves the green undated, so pending', () => {
    expect(checksOf([...F.RUNS_FINAL.slice(1), { ...F.RUNS_FINAL[0], completed_at: null }]).state).toBe('pending');
    expect(checksOf([...F.RUNS_FINAL.slice(1), { ...F.RUNS_FINAL[0], completed_at: 'not a time' }]).state).toBe('pending');
  });

  it('one failure is red, whatever else is pending', () => {
    const runs = [...F.RUNS_AT_1728, { name: 'App (typecheck + jest)', status: 'completed', conclusion: 'failure', completed_at: '2026-10-06T17:31:00Z' }];
    expect(checksOf(runs).state).toBe('failure');
  });
});

describe('#1084, replayed', () => {
  it('17:30Z: idle with CI running is a ci-wait, not a stall', () => {
    const out = findStalls(base({ now: '2026-10-06T17:30:00Z', prs: [F.pr1084(checksOf(F.RUNS_AT_1728))] }));
    expect(out).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'ci-wait' }]);
  });

  it(`17:40Z: green but inside the ${STALL_GRACE_MIN}-minute grace, so a subscription wake is not raced, and a look is due when it ends`, () => {
    expect(findStalls(base({ now: '2026-10-06T17:40:00Z' }))).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'soon', at: '2026-10-06T17:47:37.000Z' }]);
    expect(findStalls(base({ now: '2026-10-06T17:47:37Z' }))[0].kind).toBe('stalled');
  });

  it('17:48Z: green, mergeable, idle, no stop sent → stalled, with the facts-only note', () => {
    const [s] = findStalls(base({ now: '2026-10-06T17:48:00Z' }));
    expect(s).toMatchObject({ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'stalled' });
    expect(s.note).toBe(noteText('CUL-1621', F.pr1084(checksOf(F.RUNS_FINAL))));
    expect(s.note).toBe(
      '/dispatch note · CUL-1621 · #1084 at 443a08b: every check that counts passed (the last at 2026-10-06T17:37:37Z), GitHub reports it mergeable, and this session is idle.',
    );
  });

  it('the note carries no word of approval (§ Authority)', () => {
    const [s] = findStalls(base({}));
    expect(s.note).not.toMatch(/\b(go|approved|yes|merge|apply|ship it)\b/i);
  });

  it('a head already noted is not noted twice; a new head is', () => {
    const notes = [{ session: F.SESSION, sha: F.HEAD, at: '2026-10-06T18:53:00Z' }];
    const is = { row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'stalled', notedAt: '2026-10-06T18:53:00Z' };
    expect(findStalls(base({ notes }))).toEqual([{ ...is, at: '2026-10-06T19:13:00.000Z' }]);
    expect(findStalls(base({ notes, now: '2026-10-06T19:13:00Z' }))).toEqual([is]);
    // One whose time nobody can read went out some time ago: as just sent, it would stay so for ever.
    expect(findStalls(base({ notes: [{ ...notes[0], at: 'this morning' }] }))).toEqual([{ ...is, notedAt: 'this morning' }]);
    // Kept with no time at all, as the manual page asked for one, it printed "send_message: undefined".
    for (const at of [undefined, '']) expect(findStalls(base({ notes: [{ ...notes[0], at: at as string }] }))).toEqual([{ ...is, notedAt: 'an unknown time' }]);
    // The note itself prints seven letters of the commit, so one is often written down that way.
    for (const sha of [F.HEAD.slice(0, 7), F.HEAD.slice(0, 12)]) expect(findStalls(base({ notes: [{ ...notes[0], sha }] }))[0].note).toBeUndefined();
    const moved = { ...F.pr1084(checksOf(F.RUNS_FINAL)), headSha: 'abc1234' };
    expect(findStalls(base({ notes, prs: [moved] }))[0].note).toBeDefined();
  });
});

// #1792, 2026-12-17: no Mac for its native change, twice, and GitHub told nobody.
describe('a native change whose simulator run ended without a pass', () => {
  const ENDED = '2026-10-06T18:00:00Z';
  const pr = (over: object = {}) => ({ ...F.pr1084({ state: 'unsure' as const, doneAt: ENDED }), mergeable: null, ...over });
  const at = (now: string, notes: StallInput['notes'] = []) => findStalls(base({ now, prs: [pr()], notes }));

  it('is told so, whatever GitHub says about merging, once the grace is over', () => {
    expect(at('2026-10-06T18:05:00Z')).toMatchObject([{ kind: 'soon', at: '2026-10-06T18:10:00.000Z' }]);
    const [s] = at('2026-10-06T18:11:00Z');
    expect(s.note).toBe('/dispatch note · CUL-1621 · #1084 at 443a08b: the simulator run its native change waits for ended without a pass at 2026-10-06T18:00:00Z, the other checks that count passed, and this session is idle.');
    expect(s.note).not.toMatch(/\b(go|approved|yes|merge|apply|ship it)\b/i);
  });

  it('once per try: a run that ended after the last note gets another, on the same head', () => {
    const noted = (when: string) => [{ session: F.SESSION, sha: F.HEAD, at: when }];
    expect(at('2026-10-06T18:30:00Z', noted('2026-10-06T18:11:00Z'))[0]).toMatchObject({ notedAt: '2026-10-06T18:11:00Z' });
    expect(at('2026-10-06T18:30:00Z', noted('2026-10-06T17:50:00Z'))[0].note).toBeDefined();
  });

  // Its one note was spent on the failure, and when the check was run again and passed the PM was
  // asked for a merge that the session makes itself.
  it('so does a head that turned green after its last note, and one that failed again does not', () => {
    const noted = (when: string) => [{ session: F.SESSION, sha: F.HEAD, at: when }];
    expect(findStalls(base({ notes: noted('2026-10-06T17:30:00Z') }))[0].note).toMatch(/every check that counts passed/);
    expect(findStalls(base({ notes: noted('2026-10-06T17:40:00Z') }))[0].note).toBeUndefined();
    const failed = F.pr1084({ state: 'failure', doneAt: ENDED });
    expect(findStalls(base({ prs: [failed], notes: noted('2026-10-06T17:30:00Z') }))[0].note).toBeUndefined();
  });
});

// Its last push is at 17:27:21Z and its last check ended at 17:37:37Z. Only a green one was ever
// looked at: a session idle on a red one or a conflict was named by nothing, for ever.
describe('what the pull request of an idle session shows', () => {
  const green = checksOf(F.RUNS_FINAL);
  const pr = (over: object, checks: Parameters<typeof F.pr1084>[0] = green) => ({ ...F.pr1084(checks), ...over });
  const other = (mergedAt: string, state: 'merged' | 'open' = 'merged') => ({ ...F.pr1084(green), number: 1099, headRef: 'claude/another', state, mergedAt });
  const shown = (now: string, prs: StallInput['prs'], over: Partial<StallInput> = {}) => findStalls(base({ now: `2026-10-06T${now}:00Z`, prs, ...over }));
  const note = (said: string) => `/dispatch note · CUL-1621 · #1084 at 443a08b: ${said}, and this session is idle.`;

  it('a conflict with main is noted, whatever its checks say, or nobody read of them', () => {
    for (const checks of [green, { state: 'pending' as const }, { state: 'failure' as const, doneAt: '2026-10-06T18:50:00Z' }, { state: 'unsure' as const, doneAt: '2026-10-06T18:50:00Z' }, undefined]) {
      expect(shown('18:53', [{ ...pr({ mergeable: false }), checks }])).toMatchObject([{ kind: 'stalled', note: note('GitHub reports it in conflict with main') }]);
    }
  });

  it("its grace runs from this one's last push or the last merge on main, whichever was later", () => {
    const at = (now: string, ...more: StallInput['prs']) => shown(now, [pr({ mergeable: false }), ...more])[0];
    expect(at('17:36')).toMatchObject({ kind: 'soon', at: '2026-10-06T17:37:21.000Z', why: 'it conflicts with main' });
    expect(at('17:38').kind).toBe('stalled');
    expect(at('18:20', other('2026-10-06T18:15:00Z'), other('2026-10-06T16:00:00Z'))).toMatchObject({ kind: 'soon', at: '2026-10-06T18:25:00.000Z' });
    expect(at('18:26', other('2026-10-06T18:15:00Z')).kind).toBe('stalled');
    // One that has not merged moved nothing on main.
    expect(at('18:20', other('2026-10-06T18:15:00Z', 'open')).kind).toBe('stalled');
  });

  it('a failed check is noted, whatever GitHub says about merging, and dated by when it failed', () => {
    const red = { state: 'failure' as const, doneAt: '2026-10-06T18:00:00Z' };
    for (const mergeable of [true, null, undefined]) expect(shown('18:20', [pr({ mergeable }, red)])).toMatchObject([{ kind: 'stalled', note: note('a check that counts failed at 2026-10-06T18:00:00Z') }]);
    expect(shown('18:05', [pr({}, red)])).toMatchObject([{ kind: 'soon', at: '2026-10-06T18:10:00.000Z', why: 'its checks failed' }]);
    // With no time beside it, by its last push.
    expect(shown('17:36', [pr({}, { state: 'failure' })])).toMatchObject([{ kind: 'soon', at: '2026-10-06T17:37:21.000Z' }]);
    expect(shown('17:38', [pr({}, { state: 'failure' })])[0].kind).toBe('stalled');
  });

  it('each is noted once for a head, as a green one is', () => {
    const notes = [{ session: F.SESSION, sha: F.HEAD, at: '2026-10-06T18:11:00Z' }];
    for (const p of [pr({ mergeable: false }), pr({}, { state: 'failure', doneAt: '2026-10-06T18:30:00Z' }), pr({ mergeable: false }, { state: 'unsure', doneAt: '2026-10-06T18:30:00Z' })]) {
      expect(shown('18:53', [p], { notes })).toMatchObject([{ kind: 'stalled', notedAt: '2026-10-06T18:11:00Z' }]);
      expect(shown('18:53', [p], { notes })[0].note).toBeUndefined();
      // A merge on main since is no news of a conflict it was told of.
      expect(shown('18:53', [p, other('2026-10-06T18:15:00Z')], { notes })[0].note).toBeUndefined();
    }
  });

  // GitHub can leave a check queued for ever, or never start one. A look every 20 minutes found it
  // still running, all day.
  it('checks that have not finished two hours after the last push are waited for no longer', () => {
    const waiting = pr({}, { state: 'pending' });
    expect(shown('19:27', [waiting])).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'ci-wait' }]);
    expect(shown('19:28', [waiting])).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'stuck', why: 'its checks have not finished in 2 hours' }]);
    // With no push read, from when it was opened.
    expect(shown('19:27', [{ ...waiting, lastCommitAt: undefined }])[0].kind).toBe('stuck');
    // One run again on that commit is waited for from then, and one that began before it is not.
    const since = (began: string) => pr({}, { state: 'pending', since: `2026-10-06T${began}:00Z` });
    expect([shown('19:35', [since('19:30')])[0].kind, shown('21:29', [since('19:30')])[0].kind, shown('21:30', [since('19:30')])[0].kind]).toEqual(['ci-wait', 'ci-wait', 'stuck']);
    expect([shown('19:27', [since('17:00')])[0].kind, shown('19:28', [since('17:00')])[0].kind]).toEqual(['ci-wait', 'stuck']);
  });

  // GitHub forgets whether a pull request merges each time main moves.
  it('a green one GitHub has not worked out yet is read again in ten minutes, and for two hours', () => {
    const unknown = pr({ mergeable: null });
    expect(shown('18:53', [unknown])).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'soon', at: '2026-10-06T19:03:00.000Z', why: 'GitHub has not said yet whether it can merge' }]);
    expect(shown('19:37', [unknown])[0].kind).toBe('soon');
    // The first read of a morning is what makes GitHub work it out: it is read again, and not put on the PM.
    expect(shown('19:38', [unknown])).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'unread', why: 'GitHub had not worked out whether it can merge when it was asked, and has by the next read (`mergeable`)' }]);
  });

  it('what nobody read is said, and nothing is sent', () => {
    const says = (p: object, checks: Parameters<typeof F.pr1084>[0] = green) => shown('18:53', [{ ...pr(p), checks }]);
    expect(says({ mergeable: undefined })).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'unread', why: 'whether it can merge was not read (`mergeable`)' }]);
    // With no head there is no once for it, so a note would go out every run.
    expect(says({ headSha: undefined })).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'unread', why: 'its head commit was not read (`headShas`)' }]);
    expect(says({ headSha: undefined }, { state: 'pending' })[0].kind).toBe('ci-wait');
  });

  it('checks nobody read are said to be so', () => {
    expect(shown('18:53', [{ ...pr({}), checks: undefined }])).toEqual([{ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'unread', why: 'its checks were not read (`checkRuns`)' }]);
  });
});

describe('what is not a stall', () => {

  it('a PM-waiting stop whose reason only mentions CI still holds', () => {
    const wakes = [{ session: F.SESSION, kind: 'stopped' as const, reason: 'waiting on CI config ruling', at: '2026-10-06T17:28:37Z' }];
    expect(findStalls(base({ wakes }))).toEqual([]);
  });

  it('a working session', () => {
    expect(findStalls(base({ sessions: { [F.SESSION]: 'working' } }))).toEqual([]);
  });

  it('a dead session (gone or failed) is step 0\'s died row, not a stall', () => {
    expect(findStalls(base({ sessions: {} }))).toEqual([]);
    expect(findStalls(base({ sessions: { [F.SESSION]: 'failed' } }))).toEqual([]);
  });

  // Its merge or its number is asked for once its checks are over, so somebody looks then: "apply 150"
  // waited until the next morning.
  it('a parked PR (merge gate or migration) gets its own note, not this one, and a look while its checks run', () => {
    const at = (over: Partial<StallInput>) => findStalls(base({ parked: [1084], ...over }));
    const is = { row: 'CUL-1621', session: F.SESSION, pr: 1084, parked: true };
    expect(at({})).toEqual([]);
    expect(at({ prs: [F.pr1084({ state: 'pending' })] })).toEqual([{ ...is, kind: 'ci-wait' }]);
    expect(at({ now: '2026-10-06T17:40:00Z' })).toEqual([{ ...is, kind: 'soon', at: '2026-10-06T17:47:37.000Z' }]);
    // Checks that nobody read are asked for by themselves, of a database change as well.
    const unread = { ...F.pr1084(checksOf(F.RUNS_FINAL)), checks: undefined };
    for (const over of [{ now: '2026-10-06T19:30:00Z', prs: [F.pr1084({ state: 'pending' })] }, { prs: [unread] }, { prs: [{ ...unread, files: ['supabase/migrations/150_fixture_col.sql'] }] }]) expect(at(over)).toEqual([]);
    // GitHub forgets at every merge on main whether it can merge, and until that is read again nobody asks for "apply 150".
    for (const [mergeable, why] of [[null, 'GitHub had not worked out'], [undefined, 'whether it can merge was not read']] as const) {
      const green = { ...F.pr1084(checksOf(F.RUNS_FINAL)), mergeable };
      const files = [...(green.files ?? []), 'supabase/migrations/150_fixture_col.sql'];
      expect(at({ now: '2026-10-06T20:30:00Z', prs: [{ ...green, files }] })).toEqual([{ ...is, kind: 'unread', why: expect.stringContaining(why) }]);
      // One that adds no database change waits for its page's gate, which is known: the same read tells nobody more.
      for (const none of [green.files, ['supabase/migrations/README.md'], undefined]) expect(at({ now: '2026-10-06T20:30:00Z', prs: [{ ...green, files: none }] })).toEqual([]);
    }
  });

  it('another project\'s launch', () => {
    expect(findStalls(base({ alias: 'Engines v3' }))).toEqual([]);
  });

  it('a terminal wake ends it: the PR was left for the PM', () => {
    const wakes = [{ session: F.SESSION, kind: 'done' as const, reason: 'PR left for the PM', at: '2026-10-06T17:45:00Z' }];
    expect(findStalls(base({ wakes }))).toEqual([]);
    // A merge it told of was of another one: this one is open, and idle.
    expect(findStalls(base({ wakes: [{ ...wakes[0], kind: 'merged', reason: undefined }] }))[0].kind).toBe('stalled');
  });

  it('a stop waiting on the PM holds it, until the branch moves after the stop', () => {
    const wakes = [{ session: F.SESSION, kind: 'stopped' as const, reason: 'plan go', at: '2026-10-06T17:27:30Z' }];
    expect(findStalls(base({ wakes }))).toEqual([]);
    // The stop came before the last push: the child was answered and built on.
    const early = [{ ...wakes[0], at: '2026-10-06T17:00:00Z' }];
    expect(findStalls(base({ wakes: early }))[0].kind).toBe('stalled');
  });

  it('a stop that is a CI wait never holds it', () => {
    const wakes = [{ session: F.SESSION, kind: 'stopped' as const, reason: 'waiting on CI', at: '2026-10-06T17:28:37Z' }];
    expect(findStalls(base({ wakes }))[0].kind).toBe('stalled');
  });
});

// #1084's last push is at 17:27:21Z, and its session has said nothing since.
describe('whose move an open pull request is', () => {
  const said = (kind: Wake['kind'], reason?: string, at = '2026-10-06T17:45:00Z', session = F.SESSION): Wake => ({ session, kind, reason, at });
  const going = { row: 'CUL-1621', pr: 1084, going: true };
  const yours = (reason?: string) => ({ row: 'CUL-1621', pr: 1084, going: false, reason });
  const EARLY = '2026-10-06T17:00:00Z';
  const NOTED = [{ session: F.SESSION, sha: F.HEAD, at: '2026-10-06T18:00:00Z' }];
  const CLASH = { ...F.pr1084(checksOf(F.RUNS_FINAL)), mergeable: false };

  it.each<[string, Partial<StallInput>, object]>([
    ['at work', { sessions: { [F.SESSION]: 'working' } }, going],
    ['at work, on checks that never finish', { sessions: { [F.SESSION]: 'working' }, now: '2026-10-06T19:30:00Z', prs: [F.pr1084({ state: 'pending' })] }, going],
    ['idle, and its note goes out now', {}, going],
    ['idle while its checks run', { prs: [F.pr1084({ state: 'pending' })] }, going],
    ['idle on checks that are just over', { now: '2026-10-06T17:40:00Z' }, going],
    ['idle on checks nobody read', { prs: [{ ...F.pr1084(checksOf(F.RUNS_FINAL)), checks: undefined }] }, going],
    // The note went out and nothing came of it, or nothing here can send one.
    ['idle on green, and noted', { notes: NOTED }, yours()],
    ['noted for an older head', { notes: [{ ...NOTED[0], sha: 'abc1234' }] }, going],
    // Sent this minute, the note wakes its session, which was just told to do what the PM was asked for.
    ['noted, and nineteen minutes on', { notes: NOTED, now: '2026-10-06T18:19:00Z' }, going],
    ['noted, and twenty minutes on', { notes: NOTED, now: '2026-10-06T18:20:00Z' }, yours()],
    ['noted, at a time nobody can read', { notes: [{ ...NOTED[0], at: 'this morning' }] }, yours()],
    ['noted, with no time kept', { notes: [{ session: F.SESSION, sha: F.HEAD } as StallInput['notes'][number]] }, yours()],
    ['idle on a failed check, and noted this minute', { notes: NOTED, now: '2026-10-06T18:01:00Z', prs: [F.pr1084({ state: 'failure', doneAt: '2026-10-06T17:40:00Z' })] }, going],
    ['idle on a green one GitHub has not worked out in two hours', { now: '2026-10-06T19:40:00Z', prs: [{ ...F.pr1084(checksOf(F.RUNS_FINAL)), mergeable: null }] }, going],
    ['a draft, and noted', { notes: NOTED, prs: [{ ...F.pr1084(checksOf(F.RUNS_FINAL)), draft: true }] }, yours('it is still a draft, and its session is idle')],
    ['idle on a failed check, and noted', { notes: NOTED, prs: [{ ...F.pr1084({ state: 'failure', doneAt: '2026-10-06T18:00:00Z' }), draft: true }] }, yours('its checks failed, and its session is idle')],
    ['idle on a conflict, and noted', { notes: NOTED, prs: [{ ...F.pr1084(checksOf(F.RUNS_FINAL)), mergeable: false }] }, yours('it conflicts with main, and its session is idle')],
    ['idle on a simulator run that ended without a pass, and noted', { notes: NOTED, prs: [F.pr1084({ state: 'unsure', doneAt: '2026-10-06T17:50:00Z' })] }, yours('the simulator run its native change waits for ended without a pass, and its session is idle')],
    ['idle on checks that never finish', { now: '2026-10-06T19:30:00Z', prs: [F.pr1084({ state: 'pending' })] }, yours('its checks have not finished in 2 hours, and its session is idle')],
    // A parked one gets no note, so its session is waited for as long as a note would take.
    ['parked, and green a while', { parked: [1084] }, yours()],
    ['parked, on checks just over', { parked: [1084], now: '2026-10-06T17:40:00Z' }, going],
    ['parked, while its checks run', { parked: [1084], prs: [F.pr1084({ state: 'pending' })] }, going],
    ['parked, on a failed check', { parked: [1084], prs: [F.pr1084({ state: 'failure', doneAt: '2026-10-06T18:00:00Z' })] }, yours('its checks failed, and its session is idle')],
    // It asks in its own chat, and no wake said so.
    ['blocked', { sessions: { [F.SESSION]: 'blocked' } }, yours('its session waits for an answer')],
    ['blocked again, past an answered stop', { sessions: { [F.SESSION]: 'blocked' }, wakes: [said('stopped', 'plan go', EARLY)] }, yours('its session waits for an answer')],
    ['blocked, in its own words', { sessions: { [F.SESSION]: 'blocked' }, wakes: [said('stopped', 'plan go')] }, yours('plan go')],
    ['ended with its checks failed', { sessions: { [F.SESSION]: 'completed' }, notes: NOTED, prs: [F.pr1084({ state: 'failure', doneAt: '2026-10-06T18:00:00Z' })] }, yours('its checks failed, and its session is idle')],
    ['stopped for the PM, in its words', { wakes: [said('stopped', 'plan go')] }, yours('plan go')],
    ['stopped with no word why', { wakes: [said('stopped')] }, yours()],
    ['stopped, and pushed to since', { wakes: [said('stopped', 'plan go', EARLY)] }, going],
    ['stopped for its checks', { wakes: [said('stopped', 'waiting on CI')] }, going],
    ['done, the merge left to the PM', { wakes: [said('done', 'PR left for the PM')] }, yours('PR left for the PM')],
    ['done, and pushed to since', { wakes: [said('done', 'PR left for the PM', EARLY)] }, yours('PR left for the PM')],
    // Main moved after it said so, and the PM was asked for a word with nothing of that beside it.
    ['done, and in conflict with main since', { wakes: [said('done', 'PR left for the PM')], prs: [CLASH] }, { ...yours('PR left for the PM'), conflict: true }],
    ['stopped with no word why, on one', { wakes: [said('stopped')], prs: [CLASH] }, { ...yours(), conflict: true }],
    ['which its session told of', { wakes: [said('stopped', 'it conflicts with #1100: keep which?')], prs: [CLASH] }, yours('it conflicts with #1100: keep which?')],
    // What merged was an earlier one: this one is open.
    ['after a merge its session told of', { wakes: [said('merged')] }, going],
    ['by the last thing its session said', { wakes: [said('stopped', 'plan go'), said('stopped', 'waiting on PM merge', '2026-10-06T17:50:00Z')] }, yours('waiting on PM merge')],
    ['and never by another session\'s', { wakes: [said('stopped', 'plan go'), said('stopped', 'waiting on PM merge', '2026-10-06T17:50:00Z', 'session_01Other')] }, yours('plan go')],
    ['stopped, and its session closed since', { wakes: [said('stopped', 'plan go')], sessions: { [F.SESSION]: 'gone' } }, yours('plan go')],
    ['its session closed', { sessions: { [F.SESSION]: 'gone' } }, yours('its session has ended')],
    ['its session failed', { sessions: { [F.SESSION]: 'failed' } }, yours('its session has ended')],
    ['its session read by nobody', { sessions: {} }, yours('its session has ended')],
  ])('%s', (_what, over, move) => {
    expect(movesOf(base(over))).toEqual([move]);
  });

  it('the newest launch on its branch is the one that has it, by its row', () => {
    const again = { ...F.LAUNCH, row: '07', session: 'session_01Again', at: '2026-10-06T18:20:00Z' };
    expect(movesOf(base({ launches: [F.LAUNCH, again], sessions: { [F.SESSION]: 'gone', session_01Again: 'working' } }))).toEqual([{ row: 'PR-07', pr: 1084, going: true }]);
  });

  it.each<[string, Partial<StallInput>]>([
    ['one that has merged', { prs: [{ ...F.pr1084(undefined), state: 'merged' }] }],
    ['one no launch names', { launches: [] }],
    ['one whose launch names no session', { launches: [{ ...F.LAUNCH, session: undefined }] }],
    ["another project's", { alias: 'Engines v3' }],
    // It is listed as what it is, and nobody can say whose move it is.
    ['a parked one whose checks nobody read', { parked: [1084], prs: [{ ...F.pr1084(checksOf(F.RUNS_FINAL)), checks: undefined }] }],
  ])('%s is left out, and hides no other', (_what, over) => {
    expect(movesOf(base(over))).toEqual([]);
    const other = { ...F.LAUNCH, project: over.alias ?? F.ALIAS, row: '07', session: 'session_01Other', branch: 'claude/other-pr07' };
    const prs = [...(over.prs ?? base({}).prs), { ...F.pr1084(undefined), number: 1900, headRef: other.branch }];
    expect(movesOf(base({ ...over, launches: [...(over.launches ?? [F.LAUNCH]), other], prs, sessions: { [F.SESSION]: 'review_ready', session_01Other: 'working' } }))).toEqual([{ row: 'PR-07', pr: 1900, going: true }]);
  });
});
