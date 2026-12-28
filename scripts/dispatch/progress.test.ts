// The progress update (CUL-1624), replayed on The workflow audit's facts of 2026-10-06 and
// on Engines v3's run order of 2026-10-05.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { asksFor, type BoardGo } from './board.ts';
import * as E from './fixtures/facts-2026-10-05.ts';
import * as F from './fixtures/progress-workflow-audit-2026-10-06.ts';
import { planDispatch, type PlanInput } from './plan.ts';
import {
  bar,
  cyclesFrom,
  estimateLine,
  holdsFromPlan,
  localTime,
  nextFromPlan,
  nextFromQueued,
  progressEmail,
  quantile,
  renderProgress,
  sinceOf,
  unitsFromIssues,
  unitsFromPlan,
  validateProgress,
  type ProgressInput,
  type Unit,
} from './progress.ts';

const SINCE = '2026-10-05T23:56:39.000Z'; // no progress update yet: the last day

function auditInput(over: Partial<ProgressInput> = {}): ProgressInput {
  const units = unitsFromIssues(F.ISSUES, F.LAUNCHES, F.PRS, F.QUEUED);
  const own = units.filter((u) => u.state === 'running' || u.state === 'open').length;
  return {
    alias: F.ALIAS,
    now: F.NOW,
    since: SINCE,
    units,
    launches: F.LAUNCHES,
    wakes: F.WAKES,
    cycles: cyclesFrom(F.LAUNCHES, F.PRS),
    next: [...nextFromQueued(F.QUEUED), ...F.MERGE_GATED],
    holds: [{ text: 'CUL-1616 (Waiting on PM)' }, { text: 'CUL-955 (Waiting on PM)' }],
    slots: F.FREE_SLOTS + own,
    ...over,
  };
}

const AUDIT_2356 = [
  'Progress: 25 of 38 merged (66%) ▓▓▓▓▓▓░░░░ · W-A 3/3 · W-B 1/2 · W-C 0/1 · W-D 0/1 · W-E 0/2 · no milestone 21/29 · 3 in flight',
  'Scope: not read',
  'Moved since Oct 5 18:56 CT: merged CUL-1613 (#1080), CUL-1522 (#1081), CUL-1617 (#1079), CUL-1614 (#1082), CUL-1615 (#1083), CUL-1621 (#1084), CUL-1622 (#1084) · stopped CUL-1616 (Auto mode blocks hook edits) · launched CUL-1522, CUL-1613, CUL-1616, CUL-1617, CUL-1614, CUL-1615, CUL-1621, CUL-1622, CUL-1623, CUL-1624, CUL-1517',
  'Next: on CUL-1623 merging (its merge gate): CUL-1624 · on CUL-1623 + CUL-1624 merging (its merge gate): CUL-1517',
  'On you: CUL-1616 (Waiting on PM); CUL-955 (Waiting on PM)',
  "Estimate: 3 rows to run ≈ 1 round of 4 slots ≈ 36–61 min of running time, not a date (basis: 6 merged launches here, launch to merge p25 36 min · median 52 · p75 61); not counted: 2 waiting on you or a gate, 8 not on dispatch's run (no row, or worked by hand)",
].join('\n');

describe('The workflow audit at 23:56Z on 10/6 (the dry run)', () => {
  it('prints the six lines, and they validate', () => {
    const text = renderProgress(auditInput());
    expect(text).toBe(AUDIT_2356);
    expect(validateProgress(text)).toEqual([]);
  });

  it('measures the six cycles launch to merge, one per PR (CUL-1621 and CUL-1622 share #1084)', () => {
    const c = cyclesFrom(F.LAUNCHES, F.PRS);
    expect(c.map((x) => [x.id, x.pr, Math.round(x.minutes)])).toEqual([
      ['CUL-1522', 1081, 49],
      ['CUL-1613', 1080, 24],
      ['CUL-1617', 1079, 63],
      ['CUL-1614', 1082, 32],
      ['CUL-1615', 1083, 55],
      ['CUL-1621', 1084, 92],
    ]);
    // Launched again on a branch that had merged: the merge is not this launch's.
    expect(cyclesFrom([{ ...F.LAUNCHES[0], at: F.NOW }], F.PRS)).toEqual([]);
  });

  it('counts children, never their parent; drops canceled and duplicate issues', () => {
    const ids = auditInput().units.map((u) => u.id);
    expect(ids).not.toContain('CUL-1612');
    expect(ids).not.toContain('CUL-1366');
    expect(ids).not.toContain('CUL-923');
    expect(ids).not.toContain('CUL-1453');
    expect(ids).toContain('CUL-1466');
  });
});

describe('an issue\'s state, when the project has no run-order table', () => {
  const state = (id: string, units = auditInput().units) => units.find((u) => u.id === id)?.state;
  it('a merged PR beats every label', () => expect(state('CUL-1621')).toBe('merged'));
  it('an open PR is open', () => expect(state('CUL-1623')).toBe('open'));
  it('the PM\'s label beats the launch it stopped on', () => expect(state('CUL-1616')).toBe('on-you'));
  it('launched with no PR yet is running, whatever Linear\'s state says', () => expect(state('CUL-1517')).toBe('running'));
  it('started by hand, never launched, is not dispatch\'s', () => expect(state('CUL-924')).toBe('unscheduled'));
  it('queued is ready', () => {
    const units = unitsFromIssues(F.ISSUES, F.LAUNCHES, F.PRS, ['CUL-926 (after CUL-1624)']);
    expect(state('CUL-926', units)).toBe('ready');
    expect(state('CUL-925', units)).toBe('unscheduled');
  });
  it('a queued line reads its gate', () => {
    expect(nextFromQueued(['CUL-1517 (after CUL-1624)', 'CUL-926', 'none'])).toEqual([
      { id: 'CUL-1517', on: 'CUL-1624 merging' },
      { id: 'CUL-926', on: 'now' },
    ]);
  });
});

describe('a run order (Engines v3 at 21:10Z on 10/5)', () => {
  const plan0 = () => ({
    now: '2026-10-05T21:10:19Z',
    project: E.ENGINES_V3,
    others: [E.OUT_OF_BETA],
    prs: [...E.MERGED, E.PR_1064, E.PR_1072_AT_2110, E.PR_1074_AT_2110],
    issues: E.ISSUES,
    claims: E.CLAIMS_AT_2110,
    sessions: E.SESSIONS_AT_2110,
    launches: E.LAUNCHES,
    mainMigrations: E.MAIN_MIGRATIONS_THROUGH_083,
    appliedMigrations: ['vet_call_cover'],
    productionLib: E.PRODUCTION_LIB,
  });
  const plan = planDispatch(plan0());
  const units = unitsFromPlan(plan, E.MERGED);
  const state = (id: string) => units.find((u) => u.id === id)?.state;
  const freed = planDispatch({ ...plan0(), prs: [...E.MERGED, E.PR_1064], sessions: {}, launches: [] });
  const stateIn = (p: typeof plan, id: string) => unitsFromPlan(p, E.MERGED).find((u) => u.id === id)?.state;

  it('one unit per numbered row, in the page\'s waves', () => {
    expect(units.length).toBe(plan.verdicts.filter((v) => v.row).length);
    expect(units.every((u) => u.wave === plan.page.rows.find((r) => `PR-${r.id}` === u.id)?.wave)).toBe(true);
  });

  it('reads each row\'s state from its verdict', () => {
    expect(state('PR-36')).toBe('open');
    expect(state('PR-23c')).toBe('held'); // a live claim, not a PM hold
    // Clinical rows post and proceed (CUL-2995), so no PM-waiting sub-limit holds them.
    expect(state('PR-23a')).toBe('ready');
    expect(state('PR-27b')).toBe('ready');
    expect(stateIn(freed, 'PR-23a')).toBe('ready');
    expect(state('PR-33')).toBe('held');
    expect(units.filter((u) => u.state === 'merged').length).toBe(plan.verdicts.filter((v) => v.state.kind === 'merged').length);
  });

  it('a merged row carries its merge time, so "moved since" can see it', () => {
    expect(units.filter((u) => u.state === 'merged').every((u) => !!u.mergedAt)).toBe(true);
  });

  it('a row held on a ruling or a PM action is on you', () => {
    const pmRow = plan.verdicts.find((v) => v.row && v.state.kind === 'none' && v.holds.some((h) => h.kind === 'ruling' || h.kind === 'pm'));
    expect(pmRow).toBeDefined();
    expect(state(`PR-${pmRow!.row}`)).toBe('on-you');
  });

  it('next: the ready rows now, then a row waiting only on unmerged PRs, on their merge', () => {
    const next = nextFromPlan(plan);
    expect(next.filter((n) => n.on === 'now').map((n) => n.id)).toEqual(['PR-23a', 'PR-27b']);
    // With the in-flight engine rows gone, PR-36's own hold frees too.
    expect(nextFromPlan(freed).filter((n) => n.on === 'now').map((n) => n.id)).toEqual(['PR-23a', 'PR-36', 'PR-27b']);
    expect(next).toContainEqual({ id: 'PR-33', on: 'PR-31 merging' });
    expect(next).toContainEqual({ id: 'PR-30', on: 'your ruling: D2' });
  });

  it('on you: each question once, with the rows it frees by itself and the rows it holds', () => {
    const holds = holdsFromPlan(plan);
    expect(holds).toContainEqual({ text: 'your answer to D2', frees: 1, holds: 1 });
    // The last two hold one row between them, so neither frees it alone.
    const asked = holds.filter((h) => h.holds);
    expect(asked.map((h) => [h.frees, h.holds])).toEqual([[1, 1], [1, 1], [0, 1], [0, 1]]);
    // Before them, each pull request whose session's word nobody has.
    expect(holds.map((h) => h.text)).toEqual(['PR-36 (#1072)', 'PR-36a (#1074)', ...asked.map((h) => h.text)]);
  });

  // CUL-3367 R6: PR-23a's session stopped to ask, so its row waits on the PM and does not run.
  it('a session that waits for an answer is on you, and named first', () => {
    const asking = planDispatch({
      ...plan0(), prs: [...E.MERGED, E.PR_1064], claims: [], sessions: { s23a: 'blocked' },
      launches: [{ project: 'Engines v3', row: '23a', issue: 'CUL-1', session: 's23a', branch: 'claude/engines-v3-pr23a-10052000', at: '2026-10-05T20:00:00Z', how: 'go' }],
    });
    expect(asking.verdicts.find((v) => v.row === '23a')!.state).toMatchObject({ kind: 'running', onYou: 's23a' });
    expect(stateIn(asking, 'PR-23a')).toBe('on-you');
    // Only what the go itself needs comes before it.
    expect(holdsFromPlan(asking, ['"go project", to start its rows']).slice(0, 2)).toEqual([{ text: '"go project", to start its rows' }, { text: 'PR-23a waits for an answer in its session' }]);
  });
});

// CUL-3367: this update is emailed to the PM, so it says of the go what the Board says. The words
// for each thing that can hold a row are in board.test.ts, read beside the Board's own.
describe('what the update says of the go', () => {
  const NOW = '2026-11-28T12:00:00Z';
  const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
  const issues = (over: Record<string, object> = {}) => Object.fromEntries(Array.from({ length: 7 }, (_, i) => `CUL-900${i + 1}`).map((id) => [id, { id, state: 'Todo', labels: [], blockedBy: [], ...over[id] }]));
  const planOf = (over: Partial<PlanInput>, page = PAGE) =>
    planDispatch({ now: NOW, project: { name: 'Fixture go: a project for the preflight', description: page }, prs: [], issues: issues(), claims: [], sessions: {}, launches: [], mainMigrations: [], ...over });
  const go = { session: 'session_01Me', offer: 'o1', go: 'g1', at: '2026-11-28T09:00:00Z', listedAt: '2026-11-28T08:55:00Z', rows: planOf({}).page.rows.filter((r) => r.id).map((r) => ({ row: r.id, what: r.what })) };
  const PAUSED = '2026-11-28T11:00:00Z';
  const FIRST = { number: 901, title: 'Fixture go PR-01: x', state: 'merged' as const, headRef: 'claude/fixture-go-pr01-11280000', createdAt: NOW, mergedAt: NOW };

  const cycles = [30, 40, 50].map((minutes, i) => ({ id: `${i}`, pr: i, launchedAt: NOW, mergedAt: NOW, minutes }));
  const update = (p: ReturnType<typeof planOf>, says: BoardGo) =>
    renderProgress({ alias: 'Fixture go', now: NOW, since: NOW, units: unitsFromPlan(p, []), launches: [], cycles, next: nextFromPlan(p, says), holds: holdsFromPlan(p, asksFor(p, says)), slots: 6 }).split('\n');

  // PR-06 is off the path, where no "go project" reaches. A paused project said its rows were
  // ready, and that nothing waited on the PM.
  it.each<[string, Partial<PlanInput>, BoardGo, string, string]>([
    ['with no go yet, beside its offer', {}, { live: false, offered: true }, 'ready now: PR-01, PR-07', '"go project", to start its rows'],
    ['beside an offer without PR-01, whose merge was undone', { prs: [FIRST], rollbacks: [{ pr: 901 }] }, { live: false, offered: true }, 'ready now: PR-07 · on your "go 01": PR-01', '"go project", to start its rows'],
    ['under a go', { go }, { live: true }, 'ready now: PR-01, PR-07', 'nothing'],
    ['under a go the PM paused', { go }, { live: true, paused: PAUSED }, 'on your "go project" (it is paused): PR-01, PR-07', '"go project" starts it again (you paused it 11/28)'],
    ['paused where no go can count', {}, { live: false, paused: PAUSED, noGo: true }, 'on your "go" and its number (it is paused): PR-01, PR-07', '"go" and its number starts a row (you paused it 11/28); a pick: PR-01, PR-07'],
    ['paused before any go', {}, { live: false, paused: PAUSED, offered: true }, 'on your "go project" (it is paused): PR-01, PR-07', '"go project" starts it again (you paused it 11/28)'],
  ])('%s', (_what, over, says, ready, onYou) => {
    const lines = update(planOf(over), says);
    expect(lines[3]).toBe(`Next: ${ready} · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05`);
    expect(lines[4]).toBe(`On you: ${onYou}`);
  });

  it('a row one answer frees is on that answer, and on nothing else', () => {
    const asks = PAGE.replace(/^(\| 07 \|[^|]*\|[^|]*\|)[^|]*/m, '$1 Q-1 ruled (CUL-3323) ');
    const read = { ...issues(), 'CUL-3323': { id: 'CUL-3323', state: 'Todo', labels: [], blockedBy: [] } };
    expect(update(planOf({ go, issues: read }, asks), { live: true }).slice(3, 5)).toEqual([
      'Next: ready now: PR-01 · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05 · on your ruling: CUL-3323 Q-1: PR-07',
      'On you: your answer to Q-1 (CUL-3323) (frees 1, holds 1)',
    ]);
  });

  // Its answer is given and only the page is behind, or nobody read the issue it is on.
  it('a row dispatch must settle first is on dispatch once, and on no answer of the PM\'s', () => {
    const asks = PAGE.replace(/^(\| 07 \|[^|]*\|[^|]*\|)[^|]*/m, '$1 Q-1 ruled (CUL-3323) ');
    const done = { ...issues(), 'CUL-3323': { id: 'CUL-3323', state: 'Done', labels: [], blockedBy: [] } };
    for (const read of [done, issues()]) expect(update(planOf({ go, issues: read }, asks), { live: true })[3]).toBe('Next: ready now: PR-01 · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05 · on dispatch settling it first: PR-07');
  });

  // Its work may be on main already, so no pick of it is ready.
  it('a row whose issue is closed is on dispatch, with no go or with one', () => {
    const closed = { issues: issues({ 'CUL-9001': { state: 'Done' } }) };
    const next = (over: Partial<PlanInput>, says: BoardGo) => update(planOf(over), says)[3];
    expect([next(closed, { live: false, offered: true }), next({ ...closed, go }, { live: true })]).toEqual([
      'Next: on dispatch settling it first: PR-01 · ready now: PR-07 · on your "go 06": PR-06 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05',
      'Next: ready now: PR-07 · on your "go 06": PR-06 · on dispatch settling it first: PR-01 · on PR-01 merging: PR-02, PR-03, PR-04 · on PR-02 merging: PR-05',
    ]);
  });

  it('the pull requests that wait for the PM come after what the go asks and before the questions, and one that is going is not there', () => {
    const asks = PAGE.replace(/^(\| 07 \|[^|]*\|[^|]*\|)[^|]*/m, '$1 Q-1 ruled (CUL-3323) ');
    const moves = [{ row: 'PR-02', pr: 902, going: false, reason: 'plan go' }, { row: 'PR-03', pr: 903, going: true }, { row: 'CUL-9050', pr: 904, going: false }];
    expect(holdsFromPlan(planOf({ go }, asks), ['"go project", to start its rows'], moves).map((h) => h.text)).toEqual([
      '"go project", to start its rows', 'PR-02 waits for you (#902: plan go)', 'CUL-9050 waits for your merge (#904)', 'your answer to Q-1 (CUL-3323)',
    ]);
    // A session that sits on a question comes before a pull request that is done.
    const asking = { launches: [{ project: 'Fixture go', row: '04', issue: 'CUL-9004', session: 'session_04', branch: 'claude/by-hand-04', at: NOW }], sessions: { session_04: 'blocked' as const } };
    expect(holdsFromPlan(planOf({ go, ...asking }), [], moves).map((h) => h.text)).toEqual(['PR-04 waits for an answer in its session', 'PR-02 waits for you (#902: plan go)', 'CUL-9050 waits for your merge (#904)']);
    // What only a release frees is no word of theirs: it comes last, and never takes a place of one that is.
    const gated = asks.replace(/^(\*\*PR-02:\*\* .*)$/m, '$1 Merge gate: 1.2.0 is live.');
    const open = { ...FIRST, number: 902, title: 'Fixture go PR-02: x', state: 'open' as const, mergedAt: undefined, headRef: 'claude/by-hand-02' };
    expect(holdsFromPlan(planOf({ go, prs: [FIRST, open] }, gated), [], [{ row: 'PR-02', pr: 902, going: false }, moves[2]]).map((h) => h.text)).toEqual([
      'CUL-9050 waits for your merge (#904)', 'your answer to Q-1 (CUL-3323)', 'PR-02 (#902, merge gate: 1.2.0 is live)',
    ]);
  });

  // PR-02 is taken out, PR-03's issue waits for the PM and PR-06 is off the path. PR-07 has no
  // verify line, which dispatch puts right itself.
  it('a row that needs the PM\'s own word is not one to run without them; one dispatch settles is', () => {
    const p = planOf({ go, out: ['02'], issues: issues({ 'CUL-9003': { labels: ['Waiting on PM'] } }), prs: [FIRST] }, PAGE.replace('Done when: the fourth table prints. Verify with: the fixture jest suite.', 'Done when: the fourth table prints.'));
    expect(update(p, { live: true })[5]).toMatch(/^Estimate: 3 rows to run ≈ .*; not counted: 3 waiting on you or a gate$/);
  });
});

describe('the estimate', () => {
  const u = (state: Unit['state'], n = 1): Unit[] => Array.from({ length: n }, (_, i) => ({ id: `PR-${state}${i}`, wave: '', state }));
  const cyc = (...minutes: number[]) => minutes.map((m, i) => ({ id: `c${i}`, pr: i, launchedAt: '', mergedAt: '', minutes: m }));
  const est = (over: Partial<ProgressInput>) => estimateLine(auditInput(over));

  it('rounds are rows over usable slots, the range p25 to p75 of measured cycles', () => {
    expect(est({ units: u('ready', 7), slots: 3, cycles: cyc(30, 40, 50, 60, 70) })).toBe(
      'Estimate: 7 rows to run ≈ 3 rounds of 3 slots ≈ 2–3 h of running time, not a date (basis: 5 merged launches here, launch to merge p25 40 min · median 50 · p75 60)',
    );
  });

  it('switches to hours past two', () => {
    expect(est({ units: u('ready', 7), slots: 3, cycles: cyc(40, 50, 60, 70, 80) })).toContain('≈ 2.5–3.5 h of running time');
  });

  it('counts running, open, ready and held rows; names the rest beside it', () => {
    const units = [...u('running'), ...u('open'), ...u('ready'), ...u('held'), ...u('on-you'), ...u('parked'), ...u('unscheduled'), ...u('merged')];
    const line = est({ units, slots: 4, cycles: cyc(10, 20, 30) });
    expect(line).toMatch(/^Estimate: 4 rows to run ≈ 1 round of 4 slots/);
    expect(line).toMatch(/not counted: 2 waiting on you or a gate, 1 not on dispatch's run/);
  });

  it('no free slot still counts as one, never a division by zero', () => {
    expect(est({ units: u('ready', 2), slots: 0, cycles: cyc(10, 20, 30) })).toContain('2 rounds of 1 slot ');
  });

  it('too few cycles here falls back to the repo, and says so', () => {
    expect(est({ units: u('ready'), cycles: cyc(10), repoCycles: cyc(10, 20, 30) })).toContain('3 merged launches repo-wide (only 1 here)');
  });

  it('too few anywhere is no estimate, never a guess', () => {
    expect(est({ units: u('ready'), cycles: cyc(10, 20), repoCycles: cyc(10, 20) })).toBe('Estimate: none yet: 2 measured launch-to-merge cycles, 3 needed');
  });

  it('everything left waits on the PM: none to run, never a duration', () => {
    expect(est({ units: [...u('on-you', 2), ...u('merged')] })).toBe('Estimate: none to run without you; not counted: 2 waiting on you or a gate');
  });

  it('nothing left', () => {
    expect(est({ units: u('merged', 3) })).toBe('Estimate: nothing left to run');
  });
});

describe('moved since', () => {
  const moved = (over: Partial<ProgressInput>) => renderProgress(auditInput(over)).split('\n')[2];

  it('only what happened inside the window', () => {
    expect(moved({ since: '2026-10-06T17:00:00Z' })).toBe(
      'Moved since Oct 6 12:00 CT: merged CUL-1621 (#1084), CUL-1622 (#1084) · launched CUL-1621, CUL-1622, CUL-1623, CUL-1624, CUL-1517',
    );
    const again = { ...F.LAUNCHES.find((l) => l.row === 'CUL-1621')!, session: 'session_01Again', at: '2026-10-06T18:20:00Z' };
    expect(moved({ since: '2026-10-06T17:00:00Z', now: '2026-10-06T18:30:00Z', launches: [...F.LAUNCHES, again] })).toBe('Moved since Oct 6 12:00 CT: launched CUL-1621, CUL-1622');
  });

  it('a done-short wake is named with its reason', () => {
    const wakes = [{ session: 'session_015zVuzkVGS4bC3b5aSjBQi8', kind: 'done' as const, reason: 'PR left for the PM', at: '2026-10-06T19:00:00Z' }];
    expect(moved({ since: '2026-10-06T18:58:00Z', wakes })).toBe('Moved since Oct 6 13:58 CT: done short CUL-1621 (PR left for the PM) · launched CUL-1623, CUL-1624, CUL-1517');
  });

  it('nothing is "nothing"', () => {
    expect(moved({ since: F.NOW })).toBe('Moved since Oct 6 18:56 CT: nothing');
  });

  it('the window starts at the newest progress update, else a day back', () => {
    const updates = [
      { body: '**/dispatch run**\n\nLaunched …', createdAt: '2026-10-06T23:53:45Z' },
      { body: '**/dispatch progress**\n\nProgress: …', createdAt: '2026-10-05T12:45:00Z' },
      { body: '**/dispatch progress**\n\nProgress: …', createdAt: '2026-10-06T12:45:00Z' },
    ];
    expect(sinceOf(updates, F.NOW)).toBe('2026-10-06T12:45:00Z');
    expect(sinceOf(updates.slice(0, 1), F.NOW)).toBe(SINCE);
  });
});

describe('the lines', () => {
  it('a bar of ten', () => {
    expect(bar(25, 38)).toBe('▓▓▓▓▓▓░░░░');
    expect(bar(0, 0)).toBe('░░░░░░░░░░');
    expect(bar(3, 3)).toBe('▓▓▓▓▓▓▓▓▓▓');
  });

  it('a project with no rows yet is at none', () => {
    expect(renderProgress(auditInput({ units: [] })).split('\n')[0]).toContain('0 of 0 merged (0%) ░░░░░░░░░░');
  });

  it('quantiles interpolate, so an even median is the mean of the middle two', () => {
    expect(quantile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(quantile([10], 0.75)).toBe(10);
  });

  it('times print in the PM\'s zone, whatever the machine\'s', () => {
    expect(localTime('2026-10-07T12:45:00Z')).toBe('Oct 7 07:45 CT');
    expect(localTime('2026-12-07T13:45:00Z')).toBe('Dec 7 07:45 CT');
  });

  it('on you: the top three, then a count, then the index', () => {
    const holds = ['a', 'b', 'c', 'd'].map((t, i) => ({ text: t, frees: i, holds: i + 1 }));
    expect(renderProgress(auditInput({ holds, index: 'CUL-9' })).split('\n')[4]).toBe('On you: a (frees 0, holds 1); b (frees 1, holds 2); c (frees 2, holds 3) and 1 more → CUL-9');
    expect(renderProgress(auditInput({ holds: [] })).split('\n')[4]).toBe('On you: nothing');
  });

  it('next, when nothing waits to start', () => {
    expect(renderProgress(auditInput({ next: [] })).split('\n')[3]).toBe('Next: nothing queued; the next ruling or added row starts the next round');
  });

  it('a validator refuses anything but the six lines, in order, with plain ids', () => {
    expect(validateProgress(AUDIT_2356 + '\nPR body: …')).toContain('7 lines, not 6');
    expect(validateProgress(AUDIT_2356.split('\n').reverse().join('\n'))).toContain('line 1 does not start "Progress:"');
    expect(validateProgress(AUDIT_2356.replace('CUL-1616', '<issue id="x">CUL-1616</issue>'))).toContain('a link tag; write plain ids');
  });
});

describe('the email (dispatcher only, self only, the six lines only)', () => {
  const OWNER = 'pm@example.test';

  it('one recipient, the owner given; the body is the update, unchanged', () => {
    const e = progressEmail(AUDIT_2356, F.ALIAS, F.NOW, OWNER);
    expect(e).toEqual({ to: OWNER, subject: '/dispatch progress · The workflow audit · Oct 6 18:56 CT', body: AUDIT_2356 });
  });

  it('no address in the session context: skipped, and it says why', () => {
    expect(progressEmail(AUDIT_2356, F.ALIAS, F.NOW)).toEqual({ skipped: 'no owner address in the session context' });
    expect(progressEmail(AUDIT_2356, F.ALIAS, F.NOW, '  ')).toEqual({ skipped: 'no owner address in the session context' });
  });

  it('never a list of recipients', () => {
    expect(progressEmail(AUDIT_2356, F.ALIAS, F.NOW, `${OWNER}, other@example.test`)).toHaveProperty('skipped');
    expect(progressEmail(AUDIT_2356, F.ALIAS, F.NOW, `${OWNER};other@example.test`)).toHaveProperty('skipped');
  });

  it('anything beyond the six lines is not sent', () => {
    const e = progressEmail(`${AUDIT_2356}\nFrom the children: …`, F.ALIAS, F.NOW, OWNER);
    expect(e).toEqual({ skipped: 'not the six-line update (7 lines, not 6)' });
  });
});
