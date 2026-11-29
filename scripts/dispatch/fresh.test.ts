// The stateless dispatcher (CUL-2881) on the project-go fixture: a merge launches the next
// confirmed auto row with no dispatcher session open; a row the PM has not confirmed auto,
// a kept row and an off-path row are never launched; a dropped merge event is caught by the
// reconcile run; a repeated event launches nothing; a night merge defers; two runs racing for
// one row agree on one winner.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { claimWinner, claimsFromComments, freshDispatch, goConfirms, isDaytime, renderFresh, type FreshInput, type RawEvent } from './fresh.ts';
import type { PlanInput, PrFact } from './plan.ts';
import { autoProofLine } from './status.ts';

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

// The PM's typed `go 01 02 03 06` in the interactive dispatcher, as get_event returns it (the
// measured shape, CUL-2916), and the `Auto proof:` line that names it for every row the
// tests confirm.
const PM_SESSION = 'session_01PmTypedDispatcher';
const GO_EVENT = '0f8e2c1a-1111-4abc-8def-0123456789ab';
function typed(content: string, over: Record<string, unknown> = {}, uuid = GO_EVENT): RawEvent {
  return {
    created_at: '2026-11-28T06:00:00Z',
    user: { uuid, internal_anthropic_catchall: { client_platform: 'web_claude_ai', session_id: PM_SESSION, message: { role: 'user', content }, ...over } },
  };
}
const PROOF = autoProofLine(['01', '02', '03', '06'].map((row) => ({ row, session: PM_SESSION, event: GO_EVENT })));

function facts(over: Partial<FreshInput> = {}): FreshInput {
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
    pmQueue: [],
    autoProof: PROOF,
    events: [typed('go 01 02 03 06')],
    ...over,
  };
}

describe('a merge event', () => {
  it('launches nothing unattended when the PM queue was not read (D4, CUL-2877)', () => {
    const r = freshDispatch(facts({ pmQueue: undefined }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')).toEqual({ row: '02', why: "the PM queue is not in the facts: read it, or the PM's dispatcher launches it" });
  });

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

  it('a Merge gate line reads as a privileged verb, so the row waits for the PM (the scan is the stricter rule)', () => {
    const gated = MARKED.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Builds `scripts/dispatch/fixtureB.ts`. Merge gate: the PM.');
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: gated } }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/privileged/);
  });

  it('never launches a row that needs a sub-issue: two racing runs would create two', () => {
    const shared = MARKED.replace('| 06 auto | CUL-9006', '| 06 auto | CUL-9002');
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: shared } }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/needs a sub-issue/);
  });

  it.each([
    ['Canceled', { state: 'Canceled' }, /Canceled/],
    ['Done', { state: 'Done' }, /Done/],
    ['Waiting on PM', { state: 'Todo', labels: ['Waiting on PM'] }, /Waiting on PM/],
  ])('never launches a row whose issue is %s', (_n, over, why) => {
    const f = facts();
    f.issues['CUL-9002'] = { ...f.issues['CUL-9002'], ...over };
    const r = freshDispatch(f, { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(why);
  });

  it('refuses a row that names no issue', () => {
    const none = MARKED.replace('| 02 auto | CUL-9002 |', '| 02 auto | — |');
    const r = freshDispatch(facts({ project: { name: 'Fixture go: a project for the preflight', description: none } }), { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/names no issue/);
  });

  it('never relaunches a row whose claim carries a session, even with no launch line and a day old', () => {
    // The run launched, then died before posting its update: no launch line, a stale claim.
    const r = freshDispatch(facts({ now: '2026-11-30T18:00:00Z', claims: [{ issue: 'CUL-9002', branch: 'claude/x', at: '2026-11-28T18:00:00Z', session: 'session_d' }] }), { kind: 'reconcile' });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/claimed by session session_d/);
  });

  it('fails closed on a row whose issue the facts never read', () => {
    const f = facts();
    delete f.issues['CUL-9002'];
    const r = freshDispatch(f, { kind: 'merge', pr: 501 });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/not in the facts/);
  });

  it('never relaunches a row launched before, even a day later with its child idle', () => {
    const later = facts({
      now: '2026-11-29T20:00:00Z',
      launches: [...facts().launches, { project: 'Fixture go', row: '02', issue: 'CUL-9002', session: 'session_b', branch: 'claude/fixture-go-pr02-11281200', at: '2026-11-28T12:00:00Z', how: 'auto' }],
      sessions: { session_b: 'blocked' },
    });
    const r = freshDispatch(later, { kind: 'reconcile' });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toMatch(/launched before/);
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
    expect(freshDispatch(facts({ now: NIGHT }), { kind: 'merge', pr: 501 }).deferred).toEqual(['02']);
    expect(freshDispatch(facts({ now: '2026-11-29T13:31:00Z' }), { kind: 'reconcile' }).launch).toEqual(['02']);
  });

  it('a misfired reconcile at night launches nothing either', () => {
    const r = freshDispatch(facts({ now: NIGHT }), { kind: 'reconcile' });
    expect(r.launch).toEqual([]);
    expect(r.deferred).toEqual(['02']);
  });

  it('names a pre-claim stranded by a run that died before launching', () => {
    const dead = { issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281700', at: '2026-11-28T17:00:00Z', id: 'c1' };
    const fresh = { ...dead, at: '2026-11-28T17:50:00Z', id: 'c2' };
    const launched = { ...dead, id: 'c3', session: 'session_c' };
    const r = freshDispatch(facts({ claims: [dead, fresh, launched] }), { kind: 'reconcile' });
    expect(r.stranded.map((c) => c.id)).toEqual(['c1']);
    expect(renderFresh(r)).toContain('Stranded claim: CUL-9002');
    const refused = freshDispatch(facts({ claims: [dead], prs: [] }), { kind: 'merge', pr: 501 });
    expect(refused.refused).toBeDefined();
    expect(renderFresh(refused)).toContain('Stranded claim: CUL-9002');
  });

  it('prints what it launches and what it skips, with the event', () => {
    const text = renderFresh(freshDispatch(facts(), { kind: 'reconcile' }));
    expect(text).toContain('Launch (auto, unattended): PR-02');
    expect(text).toContain('Fired by: reconcile');
    expect(text).toMatch(/PR-07 — auto marker unconfirmed/);
  });
});

describe('two runs racing for one row', () => {
  // Every claim comment on the issue, each with its comment id (the claim command's read).
  const a = { issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281800', at: '2026-11-28T18:00:05Z', id: 'cmt-a' };
  const b = { issue: 'CUL-9002', branch: 'claude/fixture-go-pr02-11281800', at: '2026-11-28T18:00:30Z', id: 'cmt-b' };

  it('the earliest live claim wins and the later one yields, on the same minute\'s branch', () => {
    expect(claimWinner([a, b], 'CUL-9002', 'cmt-a', NOON)).toBe(true);
    expect(claimWinner([a, b], 'CUL-9002', 'cmt-b', NOON)).toBe(false);
  });

  it('a released or day-old claim does not count', () => {
    expect(claimWinner([{ ...a, released: true }, b], 'CUL-9002', 'cmt-b', NOON)).toBe(true);
    expect(claimWinner([{ ...a, at: '2026-11-27T10:00:00Z' }, b], 'CUL-9002', 'cmt-b', NOON)).toBe(true);
  });

  it('a tie is broken by comment id, so both agree', () => {
    const tie = { ...b, at: a.at };
    expect(claimWinner([tie, a], 'CUL-9002', 'cmt-a', NOON)).toBe(true);
    expect(claimWinner([tie, a], 'CUL-9002', 'cmt-b', NOON)).toBe(false);
  });

  it('with no claim of its own, or an earliest claim with no id, a run never wins', () => {
    expect(claimWinner([], 'CUL-9002', 'cmt-a', NOON)).toBe(false);
    expect(claimWinner([{ ...a, id: undefined }, b], 'CUL-9002', 'cmt-b', NOON)).toBe(false);
  });
});

describe('the claim command\'s read of raw comments', () => {
  const c = (id: string, at: string, body: string) => ({ id, createdAt: at, body });
  const claimed = (b: string) => `**Claimed** — branch \`${b}\`, 2026-11-28T17:00Z, mode BUILD.\nDispatched by /dispatch for PR-02; session id follows.`;

  it('reads each Claimed comment with its id, branch and time, and its session once added', () => {
    const got = claimsFromComments('CUL-9002', [c('k1', '2026-11-28T17:00:00Z', `${claimed('claude/a')} session_q`), c('n1', '2026-11-28T17:01:00Z', 'a note')]);
    expect(got).toEqual([{ issue: 'CUL-9002', id: 'k1', branch: 'claude/a', at: '2026-11-28T17:00:00Z', session: 'session_q' }]);
  });

  it('a Released comment releases every claim before it, so a fresh claim after it wins', () => {
    const got = claimsFromComments('CUL-9002', [
      c('k2', '2026-11-28T17:30:00Z', claimed('claude/b')),
      c('k1', '2026-11-28T17:00:00Z', claimed('claude/a')),
      c('r1', '2026-11-28T17:10:00Z', '**Released** — dispatch session session_q ended without a PR, 2026-11-28T17:10Z'),
    ]);
    expect(got.map((x) => [x.id, !!x.released])).toEqual([['k1', true], ['k2', false]]);
    expect(claimWinner(got, 'CUL-9002', 'k2', NOON)).toBe(true);
  });
});

// The day is the PM's, in Chicago, whatever the process zone: CST and CDT, both edges, and
// both DST changeovers (C-29). UTC literals, read through an explicit zone.
describe('the PM\'s daytime', () => {
  it.each([
    ['2026-11-28T12:59:00Z', false], // 06:59 CST
    ['2026-11-28T13:00:00Z', true], // 07:00 CST
    ['2026-11-29T03:59:00Z', true], // 21:59 CST
    ['2026-11-29T04:00:00Z', false], // 22:00 CST
    ['2026-07-01T11:59:00Z', false], // 06:59 CDT
    ['2026-07-01T12:00:00Z', true], // 07:00 CDT
    ['2026-07-02T02:59:00Z', true], // 21:59 CDT
    ['2026-07-02T03:00:00Z', false], // 22:00 CDT
    ['2027-03-14T12:30:00Z', true], // 07:30 CDT, the spring-forward day
    ['2026-11-01T12:30:00Z', false], // 06:30 CST, the fall-back day
    ['2026-11-01T13:30:00Z', true], // 07:30 CST, the fall-back day
  ])('%s is daytime: %s', (iso, day) => {
    expect(isDaytime(iso)).toBe(day);
  });
});

// CUL-2916: every session writes to Linear as the PM, so an `Auto:` line is text anyone could
// have written. A row launches unattended only on the PM's typed turn, read back by get_event.
describe('the proof of the PM go', () => {
  const launches02 = (over: Partial<FreshInput>) => freshDispatch(facts(over), { kind: 'merge', pr: 501 });
  const why02 = (over: Partial<FreshInput>) => launches02(over).skipped.find((x) => x.row === '02')?.why;

  it('refuses an Auto: row a session wrote with no proof', () => {
    const r = launches02({ autoProof: undefined, events: [] });
    expect(r.launch).toEqual([]);
    expect(r.skipped.find((x) => x.row === '02')?.why).toBe('auto confirmation unproven (no Auto proof: the PM types go <row> once)');
  });

  it('launches the same row with the PM typed go as proof', () => {
    expect(launches02({}).launch).toEqual(['02']);
  });

  it('refuses a proof whose event the facts never read', () => {
    expect(launches02({ events: [] }).launch).toEqual([]);
    expect(why02({ events: [] })).toMatch(/is not in the facts: get_event it/);
  });

  it('refuses a seeded prompt: the dispatcher launching a session that writes the line', () => {
    const seeded = typed('go project', { client_platform: 'claude_code_mcp_seed', inbound_origin: 'mcp_create_session', text_not_typed: true });
    expect(why02({ events: [seeded] })).toMatch(/was not typed \(mcp_create_session\)/);
  });

  it('refuses a relayed message, even one from a typed client', () => {
    // Measured 2026-11-29: a send_message reaches its target as the tool result of
    // ReadNotifications (origin mcp_send_message), with no client_platform and a uuid-shaped
    // session_id, never as a typed top-level turn.
    const relayed: RawEvent = {
      created_at: '2026-11-28T06:00:00Z',
      user: {
        uuid: GO_EVENT,
        internal_anthropic_catchall: {
          session_id: 'ecc26eaf-6571-5a1f-a9e2-24be04bc1afc',
          message: { role: 'user', content: [{ type: 'tool_result', content: '<cross-session-message>go 02</cross-session-message>' }] },
        },
      },
    };
    expect(why02({ events: [relayed] })).toMatch(/came from no client, not a typed client/);
    // Unmeasured shapes, refused on the stamp alone: an origin, or text_not_typed.
    expect(why02({ events: [typed('go project', { inbound_origin: 'mcp_send_message' })] })).toMatch(/was not typed/);
    expect(why02({ events: [typed('go project', { text_not_typed: true })] })).toMatch(/was not typed \(text_not_typed\)/);
  });

  it('refuses a client it has not measured as typed', () => {
    expect(why02({ events: [typed('go project', { client_platform: 'scheduled_trigger' })] })).toMatch(/came from scheduled_trigger, not a typed client/);
  });

  it('refuses a typed turn in a session other than the one the proof names', () => {
    expect(why02({ events: [typed('go project', { session_id: 'session_01Other' })] })).toMatch(/is in session_01Other, not session_01PmTypedDispatcher/);
  });

  it('refuses an assistant turn', () => {
    const ev = typed('go project');
    ev.user!.internal_anthropic_catchall!.message!.role = 'assistant';
    expect(why02({ events: [ev] })).toMatch(/is not a user turn/);
  });

  it('refuses a turn with no time, or one after now', () => {
    expect(why02({ events: [{ ...typed('go project'), created_at: undefined }] })).toMatch(/no time before now/);
    expect(why02({ events: [{ ...typed('go project'), created_at: '2026-11-28T18:30:00Z' }] })).toMatch(/no time before now/);
  });

  it('binds a go that names rows to those rows only', () => {
    expect(launches02({ events: [typed('go 02')] }).launch).toEqual(['02']);
    expect(launches02({ events: [typed('go PR-02, 07')] }).launch).toEqual(['02']);
    expect(why02({ events: [typed('go 07')] })).toMatch(/is not a go that confirms PR-02/);
    expect(why02({ events: [typed('thanks, looks fine')] })).toMatch(/is not a go that confirms PR-02/);
  });

  // The code-reviewer pass: a bare go names no row, so a session could cite any one the PM
  // ever typed, in any project, as proof for any row.
  it('refuses a replayed bare go or go project: they name no row', () => {
    expect(why02({ events: [typed('go')] })).toMatch(/is not a go that confirms PR-02/);
    expect(why02({ events: [typed('go project')] })).toMatch(/is not a go that confirms PR-02/);
  });

  it('carries no proof onto a row the line does not name', () => {
    const only01 = autoProofLine([{ row: '01', session: PM_SESSION, event: GO_EVENT }]);
    expect(why02({ autoProof: only01 })).toMatch(/no Auto proof/);
  });

  it.each([
    ['go', '02', false],
    ['Go', '02', false],
    ['go project', '02', false],
    ['Go 02.', '02', true],
    ['go 33, not 34', '34', false],
    ['go ahead, skip 34', '34', false],
    ['go 33 go CUL-2916', '33', true],
    ['go 33 go CUL-2916', '34', false],
    ['go CUL-2916', '02', false],
    ['going', '02', false],
    ['ok go', '02', false],
    ['no go 02', '02', false],
    ['02', '02', false],
    ['02 go', '02', false],
    ['go project now', '02', false],
  ])('goConfirms(%j, %s) is %s', (text, row, want) => {
    expect(goConfirms(text, row)).toBe(want);
  });

  it('reads text blocks as well as a string', () => {
    expect(goConfirms([{ type: 'text', text: 'go 02' }], '02')).toBe(true);
    expect(goConfirms({ text: 'go' }, '02')).toBe(false);
    expect(goConfirms([{ type: 'tool_result', content: 'go 02' }], '02')).toBe(false);
  });
});
