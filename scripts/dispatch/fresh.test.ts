// The stateless dispatcher (CUL-2881) on the project-go fixture: a merge launches the next
// confirmed auto row with no dispatcher session open; a row the PM has not confirmed auto,
// a kept row and an off-path row are never launched; a dropped merge event is caught by the
// reconcile run; a repeated event launches nothing; a night merge defers; two runs racing for
// one row agree on one winner.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { claimWinner, freshDispatch, isDaytime, renderFresh } from './fresh.ts';
import type { PlanInput, PrFact } from './plan.ts';

const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
// 12:00Z is 06:00 in Chicago (CST); 18:00Z is noon.
const NOON = '2026-11-28T18:00:00Z';
const NIGHT = '2026-11-28T08:00:00Z';

// After `go project`: PR-01 and PR-02 are marked and confirmed. PR-07 is marked on the page
// by someone, never confirmed. PR-03 (clinical) and PR-06 (off the path) carry the marker too.
const MARKED = PAGE.replace('| 01 | CUL-9001', '| 01 auto | CUL-9001')
  .replace('| 02 | CUL-9002', '| 02 auto | CUL-9002')
  .replace('| 03 | CUL-9003', '| 03 auto | CUL-9003')
  .replace('| 06 | CUL-9006', '| 06 auto | CUL-9006')
  .replace('| 07 | CUL-9007', '| 07 auto | CUL-9007');

const PR01: PrFact = {
  number: 501,
  title: 'Fixture go PR-01: the first printer',
  state: 'merged',
  headRef: 'claude/fixture-go-pr01-11281000',
  createdAt: '2026-11-28T10:00:00Z',
  mergedAt: '2026-11-28T17:55:00Z',
  files: ['scripts/dispatch/fixtureA.ts'],
};

function facts(over: Partial<PlanInput> = {}): PlanInput {
  const issues: PlanInput['issues'] = {};
  for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
  return {
    now: NOON,
    project: { name: 'Fixture go: a project for the preflight', description: MARKED },
    prs: [PR01],
    issues,
    claims: [],
    sessions: {}, // no session open: nothing is running, no dispatcher is live
    launches: [
      { project: 'Fixture go', row: '01', issue: 'CUL-9001', session: 'session_a', branch: PR01.headRef, at: '2026-11-28T10:00:00Z', how: 'auto' },
    ],
    mainMigrations: ['supabase/migrations/149_before.sql'],
    previousAuto: ['01', '02'],
    ...over,
  };
}

describe('a merge event', () => {
  it('launches the next confirmed auto row with no session open', () => {
    const r = freshDispatch(facts(), { kind: 'merge', pr: 501 });
    expect(r.refused).toBeUndefined();
    expect(r.launch).toEqual(['02']);
  });

  it('never launches a row the PM has not confirmed auto', () => {
    const r = freshDispatch(facts(), { kind: 'merge', pr: 501 });
    expect(r.launch).not.toContain('07');
    expect(r.skipped.find((s) => s.row === '07')?.why).toMatch(/unconfirmed/);
  });

  it('never launches an unmarked row, even on the Auto: line', () => {
    const unmarked = MARKED.replace('| 02 auto | CUL-9002', '| 02 | CUL-9002');
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: unmarked } }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((s) => s.row === '02')?.why).toMatch(/not marked auto/);
  });

  it('never launches a kept row, even confirmed', () => {
    const r = freshDispatch(facts({ previousAuto: ['01', '02', '03'] }), { kind: 'merge', pr: 501 });
    expect(r.launch).not.toContain('03');
    expect(r.skipped.find((s) => s.row === '03')?.why).toMatch(/not auto-eligible/);
  });

  it('never launches an off-path row, even confirmed', () => {
    const r = freshDispatch(facts({ previousAuto: ['01', '02', '06'] }), { kind: 'merge', pr: 501 });
    expect(r.launch).not.toContain('06');
    expect(r.skipped.find((s) => s.row === '06')?.why).toMatch(/off the Done means path/);
  });

  it('still launches a row flagged only as needing a sub-issue (it creates one first)', () => {
    const shared = MARKED.replace('| 06 auto | CUL-9006', '| 06 auto | CUL-9002');
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: shared } }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual(['02']);
  });

  it('launches nothing on a first dispatch', () => {
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: MARKED, firstDispatch: true } }), { kind: 'reconcile' });
    expect(r.launch).toEqual([]);
  });

  it('refuses an event whose PR did not merge', () => {
    const r = freshDispatch(facts({ prs: [{ ...PR01, state: 'closed', mergedAt: undefined }] }), { kind: 'merge', pr: 501 });
    expect(r.refused).toMatch(/not merged/);
    expect(r.launch).toEqual([]);
  });

  it('defers to the reconcile run when it lands at night', () => {
    expect(isDaytime(NIGHT)).toBe(false);
    expect(isDaytime(NOON)).toBe(true);
    const r = freshDispatch(facts({ now: NIGHT }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.deferred).toEqual(['02']);
  });

  it('a repeated event after the launch launches nothing', () => {
    const launched = facts({
      claims: [{ issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281800', at: '2026-11-28T18:00:00Z' }],
      launches: [...facts().launches, { project: 'Fixture go', row: '02', issue: 'CUL-9002', session: 'session_b', branch: 'claude/fixture-go-pr02-11281800', at: '2026-11-28T18:00:00Z', how: 'auto' }],
      sessions: { session_b: 'working' },
      now: '2026-11-28T18:05:00Z',
    });
    expect(freshDispatch(launched, { kind: 'merge', pr: 501 }).launch).toEqual([]);
  });
});

describe('the reconcile run', () => {
  it('catches a dropped merge event: the row it would have launched launches', () => {
    // PR-01 merged and no fresh session ran (the event was dropped): nothing launched PR-02.
    const next = facts({ now: '2026-11-29T13:31:00Z' }); // 07:31 in Chicago
    const r = freshDispatch(next, { kind: 'reconcile' });
    expect(r.launch).toEqual(['02']);
    expect(r.deferred).toEqual([]);
  });

  it('launches what a night merge deferred', () => {
    expect(freshDispatch(facts({ now: NIGHT }), { kind: 'reconcile' }).launch).toEqual(['02']);
  });

  it('prints what it launches and what it skips, with the event', () => {
    const text = renderFresh(freshDispatch(facts(), { kind: 'reconcile' }));
    expect(text).toContain('Launch (auto, unattended): PR-02');
    expect(text).toContain('Fired by: reconcile');
    expect(text).toMatch(/PR-07 — auto marker unconfirmed/);
  });
});

describe('two runs racing for one row', () => {
  const a = { issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281800', at: '2026-11-28T18:00:00Z' };
  const b = { issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281801', at: '2026-11-28T18:00:40Z' };

  it('the earliest live claim wins and the later one yields', () => {
    expect(claimWinner([a, b], 'CUL-9002', a.branch, NOON)).toBe(true);
    expect(claimWinner([a, b], 'CUL-9002', b.branch, NOON)).toBe(false);
  });

  it('a released or day-old claim does not count', () => {
    expect(claimWinner([{ ...a, released: true }, b], 'CUL-9002', b.branch, NOON)).toBe(true);
    expect(claimWinner([{ ...a, at: '2026-11-27T10:00:00Z' }, b], 'CUL-9002', b.branch, NOON)).toBe(true);
  });

  it('a tie is broken by branch name, so both agree', () => {
    const tie = { ...b, at: a.at };
    expect(claimWinner([tie, a], 'CUL-9002', a.branch, NOON)).toBe(true);
    expect(claimWinner([tie, a], 'CUL-9002', tie.branch, NOON)).toBe(false);
  });

  it('with no claim of its own, a run never wins', () => {
    expect(claimWinner([], 'CUL-9002', a.branch, NOON)).toBe(false);
  });
});
