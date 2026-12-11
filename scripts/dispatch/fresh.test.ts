// The stateless dispatcher (CUL-2881) on the project-go fixture: a merge launches the next
// confirmed auto row with no dispatcher session open; a row the PM has not confirmed auto,
// a kept row and an off-path row are never launched; a dropped merge event is caught by the
// reconcile run; a repeated event launches nothing; a night merge defers; two runs racing for
// one row agree on one winner.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { claimWinner, claimsFromComments, freshDispatch, goConfirms, isDaytime, renderFresh, whyUnproven, type FreshInput, type RawEvent } from './fresh.ts';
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

// The PM's typed `auto 01 02 03 06` in the interactive dispatcher, as get_event returns it
// (the measured stamp, CUL-2916), the `Auto proof:` line that names it for every row the
// tests confirm, and the session's opening `/dispatch Fixture go` that makes it this
// project's dispatcher (CUL-2927).
const PM_SESSION = 'session_01PmTypedDispatcher';
const GO_EVENT = '0f8e2c1a-1111-4abc-8def-0123456789ab';
const OPEN_EVENT = '0f8e2c1a-0000-4abc-8def-0123456789ab';
function typed(content: unknown, over: Record<string, unknown> = {}, uuid = GO_EVENT, at = '2026-11-28T06:00:00Z'): RawEvent {
  return {
    created_at: at,
    user: { uuid, internal_anthropic_catchall: { client_platform: 'web_claude_ai', session_id: PM_SESSION, message: { role: 'user', content }, ...over } },
  };
}
const opened = (content: unknown, over: Record<string, unknown> = {}) => typed(content, over, OPEN_EVENT, '2026-11-28T05:00:00Z');
const OPENERS = { [PM_SESSION]: [opened('/dispatch Fixture go')] };
const PROOF = autoProofLine(['01', '02', '03', '06'].map((row) => ({ row, session: PM_SESSION, event: GO_EVENT })));

// Measured 2026-12-06 (CUL-2927), read from a past run of a fresh-session-per-fire scheduled
// task: a synthetic preamble, then the seeded prompt. The fresh dispatcher's own session
// opens exactly so, so neither proves a go nor makes its session a dispatcher.
const TRIGGER_PREAMBLE = { inbound_origin: 'trigger_fire', isSynthetic: true, shouldQuery: false };
const TRIGGER_SEED = { client_platform: 'scheduled_trigger', inbound_origin: 'trigger_fire', triggerFireReason: 'scheduled' };
function fired(content: string, stamp: Record<string, unknown>, uuid: string, at: string): RawEvent {
  return { created_at: at, user: { uuid, internal_anthropic_catchall: { ...stamp, message: { role: 'user', content } } as never } };
}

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
    events: [typed('auto 01 02 03 06')],
    openers: OPENERS,
    projects: [{ name: 'Engines v3', description: 'Alias: Engines' }],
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

  // A12, CUL-2997: a kept row launches once confirmed; a migration row never does.
  it('launches a kept row once confirmed', () => {
    const r = freshDispatch(facts({ previousAuto: ['01', '02', '03'] }), { kind: 'merge', pr: 501 });
    expect(r.launch).toContain('03');
  });

  it('never launches a migration row, even confirmed', () => {
    const proof = autoProofLine(['01', '02', '04'].map((row) => ({ row, session: PM_SESSION, event: GO_EVENT })));
    const marked = MARKED.replace('| 04 | CUL-9004', '| 04 auto | CUL-9004');
    const r = freshDispatch(
      facts({ previousAuto: ['01', '02', '04'], autoProof: proof, events: [typed('auto 01 02 04')], project: { name: 'Fixture go: a project for the preflight', description: marked } }),
      { kind: 'merge', pr: 501 },
    );
    expect(r.launch).not.toContain('04');
    expect(r.skipped.find((s) => s.row === '04')?.why).toMatch(/not auto-eligible \(migration\)/);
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
    expect(r.skipped.find((x) => x.row === '02')?.why).toBe('auto confirmation unproven (no Auto proof: the PM types auto <row> once)');
  });

  it('launches the same row with the PM typed auto as proof', () => {
    expect(launches02({}).launch).toEqual(['02']);
  });

  it('refuses a proof whose event the facts never read', () => {
    expect(launches02({ events: [] }).launch).toEqual([]);
    expect(why02({ events: [] })).toMatch(/is not in the facts: get_event it/);
  });

  it('refuses a seeded prompt: the dispatcher launching a session that writes the line', () => {
    const seeded = typed('auto 02', { client_platform: 'claude_code_mcp_seed', inbound_origin: 'mcp_create_session', text_not_typed: true });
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
          message: { role: 'user', content: [{ type: 'tool_result', content: '<cross-session-message>auto 02</cross-session-message>' }] },
        },
      },
    };
    expect(why02({ events: [relayed] })).toMatch(/came from no client, not a typed client/);
    // Unmeasured shapes, refused on the stamp alone: an origin, text_not_typed, isSynthetic.
    expect(why02({ events: [typed('auto 02', { inbound_origin: 'mcp_send_message' })] })).toMatch(/was not typed/);
    expect(why02({ events: [typed('auto 02', { text_not_typed: true })] })).toMatch(/was not typed \(text_not_typed\)/);
    expect(why02({ events: [typed('auto 02', { isSynthetic: true })] })).toMatch(/was not typed \(isSynthetic\)/);
  });

  // CUL-2927: the measured first turns of a fresh-session scheduled task, carrying the very
  // text that would otherwise prove the row.
  it('refuses the measured scheduled-task first turns as proof', () => {
    const seed = fired('auto 02', TRIGGER_SEED, GO_EVENT, '2026-11-28T06:00:00Z');
    expect(why02({ events: [seed] })).toMatch(/was not typed \(trigger_fire\)/);
    const preamble = fired('auto 02', TRIGGER_PREAMBLE, GO_EVENT, '2026-11-28T06:00:00Z');
    expect(why02({ events: [preamble] })).toMatch(/was not typed \(trigger_fire\)/);
    // With the origin gone, the client alone still refuses.
    expect(why02({ events: [typed('auto 02', { client_platform: 'scheduled_trigger' })] })).toMatch(/came from scheduled_trigger, not a typed client/);
  });

  it('refuses a typed turn in a session other than the one the proof names', () => {
    expect(why02({ events: [typed('auto 02', { session_id: 'session_01Other' })] })).toMatch(/is in session_01Other, not session_01PmTypedDispatcher/);
  });

  it('refuses an assistant turn', () => {
    const ev = typed('auto 02');
    ev.user!.internal_anthropic_catchall!.message!.role = 'assistant';
    expect(why02({ events: [ev] })).toMatch(/is not a user turn/);
  });

  it('refuses a turn with no time, or one after now', () => {
    expect(why02({ events: [{ ...typed('auto 02'), created_at: undefined }] })).toMatch(/no time before now/);
    expect(why02({ events: [{ ...typed('auto 02'), created_at: '2026-11-28T18:30:00Z' }] })).toMatch(/no time before now/);
  });

  it('binds an auto that names rows to those rows only', () => {
    expect(launches02({ events: [typed('auto 02')] }).launch).toEqual(['02']);
    expect(launches02({ events: [typed('auto PR-02, 07')] }).launch).toEqual(['02']);
    expect(why02({ events: [typed('auto 07')] })).toMatch(/is not an auto that confirms PR-02/);
    expect(why02({ events: [typed('thanks, looks fine')] })).toMatch(/is not an auto that confirms PR-02/);
  });

  // CUL-2927 B3: a pick is `go 02`. Were it also the auto word, any past pick (a refused one
  // included) would prove standing launch authority.
  it('refuses a pick: go 02 is no auto confirmation', () => {
    expect(why02({ events: [typed('go 02')] })).toMatch(/is not an auto that confirms PR-02/);
    expect(why02({ events: [typed('go 01 02 03 06')] })).toMatch(/is not an auto that confirms PR-02/);
    expect(launches02({ events: [typed('go PR-02')] }).launch).toEqual([]);
  });

  it('refuses a replayed bare go, auto or go project: they name no row', () => {
    for (const t of ['go', 'auto', 'go project', 'auto project']) expect(why02({ events: [typed(t)] })).toMatch(/is not an auto that confirms PR-02/);
  });

  it('carries no proof onto a row the line does not name', () => {
    const only01 = autoProofLine([{ row: '01', session: PM_SESSION, event: GO_EVENT }]);
    expect(why02({ autoProof: only01 })).toMatch(/no Auto proof/);
  });

  it.each([
    ['auto', '02', false],
    ['Auto 02.', '02', true],
    ['AUTO PR-02', '02', true],
    ['auto 33, not 34', '34', false],
    ['auto ahead, skip 34', '34', false],
    ['auto 33 auto CUL-2916', '33', true],
    ['auto 33 auto CUL-2916', '34', false],
    ['auto CUL-2916', '02', false],
    ['autos 02', '02', false],
    ['ok auto 02', '02', false],
    ['no auto 02', '02', false],
    ['02', '02', false],
    ['02 auto', '02', false],
    ['go 02', '02', false],
    ['go auto 02', '02', false],
    ['auto go 02', '02', false],
    ['go project', '02', false],
  ])('goConfirms(%j, %s) is %s', (text, row, want) => {
    expect(goConfirms(text, row)).toBe(want);
  });

  it('reads text blocks as well as a string', () => {
    expect(goConfirms([{ type: 'text', text: 'auto 02' }], '02')).toBe(true);
    expect(goConfirms({ text: 'auto' }, '02')).toBe(false);
    expect(goConfirms([{ type: 'tool_result', content: 'auto 02' }], '02')).toBe(false);
  });
});

// CUL-2927 B2: an `auto 02` proves this project's row only when its session is this project's
// dispatcher: the PM opened it with `/dispatch <alias>`, its first typed turn.
describe('the proof session is this project\'s dispatcher', () => {
  const why02 = (over: Partial<FreshInput>) => freshDispatch(facts(over), { kind: 'merge', pr: 501 }).skipped.find((x) => x.row === '02')?.why;
  const openWith = (...evs: RawEvent[]) => ({ openers: { [PM_SESSION]: evs } });

  it('launches when the proof session opened with /dispatch <alias>, in either form', () => {
    expect(why02({})).toBeUndefined();
    expect(why02(openWith(opened('/dispatch fixture-go')))).toBeUndefined();
    expect(why02(openWith(opened('/dispatch Fixture go: a project for the preflight')))).toBeUndefined();
    expect(why02(openWith(opened([{ type: 'text', text: '<command-message>dispatch</command-message>\n<command-name>/dispatch</command-name>\n<command-args>Fixture go</command-args>' }])))).toBeUndefined();
  });

  it('refuses an auto typed in another project\'s dispatcher', () => {
    expect(why02(openWith(opened('/dispatch Engines v3')))).toMatch(/did not open with \/dispatch Fixture go/);
    expect(why02(openWith(opened('/dispatch')))).toMatch(/did not open with/);
    expect(why02(openWith(opened('/dispatch Fixture go and Engines v3')))).toMatch(/did not open with/);
    expect(why02(openWith(opened('/dispatchFixture go')))).toMatch(/did not open with/);
    expect(why02(openWith(opened('please run /dispatch Fixture go')))).toMatch(/did not open with/);
  });

  it('refuses an auto typed in a session that was never a dispatcher', () => {
    expect(why02(openWith(opened('please fix the tab bar'), typed('/dispatch Fixture go', {}, 'late', '2026-11-28T05:30:00Z')))).toMatch(/did not open with/);
  });

  it('reads the FIRST typed turn, whatever order the facts hold', () => {
    const later = typed('/dispatch Engines v3', {}, 'later', '2026-11-28T05:30:00Z');
    expect(why02(openWith(later, opened('/dispatch Fixture go')))).toBeUndefined();
    const early = typed('/dispatch Engines v3', {}, 'early', '2026-11-28T04:00:00Z');
    expect(why02(openWith(opened('/dispatch Fixture go'), early))).toMatch(/did not open with/);
  });

  // The adversarial passes at PR-45: a slug two projects share, by name or by alias, in
  // any state, opens neither one's dispatcher.
  it('opens only when no other project, in any state, answers to the opener', () => {
    // Read the check itself: another project in the facts can change what the plan proposes.
    const why02 = (over: Partial<FreshInput>) => whyUnproven(facts(over), '02');
    const full = openWith(opened('/dispatch Fixture go: a project for the preflight'));
    const twins: [string, string][] = [
      ['Fixture go: another one', 'no alias line'], // the same pre-colon alias
      ['Engines v3', 'Alias: fixture-go'], // another page's alias is this one's alias
      ['Fixture go', 'Alias: Engines v3'], // another project's name is this one's alias
    ];
    for (const [name, description] of twins) {
      expect(why02({ projects: [{ name, description }] })).toMatch(new RegExp(`which ${name} answers to too`));
    }
    // Another page's alias, or a name that slugs the same, equal to this one's full name.
    expect(why02({ ...full, projects: [{ name: 'Engines', description: 'Alias: Fixture go: a project for the preflight' }] })).toMatch(/which Engines answers to too/);
    expect(why02({ ...full, projects: [{ name: 'Fixture go -- a project for the preflight', description: 'x' }] })).toMatch(/answers to too/);
    expect(why02({ projects: undefined })).toMatch(/no project list is in the facts to rule out a twin/);
    expect(why02({ ...full, projects: undefined })).toMatch(/no project list is in the facts/);
    // This project in its own list is no twin; an unrelated one is none either.
    expect(why02({ projects: [{ name: 'Fixture go: a project for the preflight', description: 'x' }, { name: 'Engines v3', description: 'x' }] })).toBeUndefined();
    expect(why02({ ...full })).toBeUndefined();
  });

  it('refuses an opener with no time: it would stop the sort', () => {
    const undated = { ...typed('noise', { isSynthetic: true }, 'u'), created_at: undefined };
    const early = typed('please fix the tab bar', {}, 'e', '2026-11-28T04:00:00Z');
    expect(why02(openWith(opened('/dispatch Fixture go'), undated, early))).toMatch(/has an opener with no time/);
    expect(why02(openWith({ ...early, created_at: 'not a time' }, opened('/dispatch Fixture go')))).toMatch(/has an opener with no time/);
  });

  it('reads the expanded command only as the whole turn', () => {
    const inside = '<command-name>/dispatch</command-name><command-args>Fixture go</command-args>';
    expect(why02(openWith(opened(`see ${inside}`)))).toMatch(/did not open with/);
    expect(why02(openWith(opened(`${inside} and more`)))).toMatch(/did not open with/);
    expect(why02(openWith(opened(inside)))).toBeUndefined();
  });

  it('refuses a session with no openers read, or none typed', () => {
    expect(why02({ openers: undefined })).toMatch(/has no openers in the facts: list_events it/);
    expect(why02({ openers: { session_01Other: [opened('/dispatch Fixture go')] } })).toMatch(/has no openers in the facts/);
    expect(why02(openWith())).toMatch(/has no typed turn in the facts/);
  });

  // The fresh dispatcher's own session opens with a seeded `/dispatch <alias>`: the measured
  // scheduled-task shape. It is no typed opener, so its session is no PM's dispatcher.
  it('skips the measured scheduled-task first turns: a fresh run is no typed dispatcher', () => {
    const preamble = fired('This run can see your recent conversation.', TRIGGER_PREAMBLE, 'pre', '2026-11-28T04:00:00Z');
    const seed = fired('/dispatch Fixture go', TRIGGER_SEED, 'seed', '2026-11-28T04:00:01Z');
    expect(why02(openWith(preamble, seed))).toMatch(/has no typed turn in the facts/);
    // A later typed turn is then the first typed one, and it must itself be the /dispatch.
    expect(why02(openWith(preamble, seed, opened('auto 02')))).toMatch(/did not open with/);
  });

  it('skips seeded, relayed and other-session turns to find the first typed one', () => {
    const seeded = typed('/dispatch Engines v3', { inbound_origin: 'mcp_create_session', text_not_typed: true }, 's', '2026-11-28T04:00:00Z');
    const other = typed('/dispatch Engines v3', { session_id: 'session_01Other' }, 'o', '2026-11-28T04:00:00Z');
    expect(why02(openWith(seeded, other, opened('/dispatch Fixture go')))).toBeUndefined();
  });

  it('refuses an opener that is not before the proof', () => {
    expect(why02(openWith(typed('/dispatch Fixture go', {}, OPEN_EVENT, '2026-11-28T07:00:00Z')))).toMatch(/first typed turn is not before the proof/);
    expect(why02(openWith({ ...opened('/dispatch Fixture go'), created_at: undefined }))).toMatch(/has an opener with no time/);
  });
});

// The CLI on the same facts: `fresh` launches the proven row, and drops from `Auto:` a row
// confirmed only by a pick or from another project's dispatcher (CUL-2927).
describe('cli.ts fresh', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-fresh-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = (over: Partial<FreshInput>) => {
    const file = path.join(dir, `facts-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...facts(over), dispatcher: 'session_01Fresh' }));
    return spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/dispatch/cli.ts', 'fresh', file, '--event', 'merge:501'], {
      cwd: path.resolve(__dirname, '../..'),
      encoding: 'utf8',
    });
  };

  it('launches on a typed auto in this project\'s dispatcher', () => {
    const out = run({});
    expect(out.status).toBe(0);
    expect(out.stdout).toContain('Launch (auto, unattended): PR-02');
    expect(out.stdout).toMatch(/Auto: PR-02/);
    expect(out.stdout).not.toContain('Dropped from Auto:');
  });

  it('drops a row a pick confirmed, and one from another dispatcher', () => {
    const pick = run({ events: [typed('go 01 02 03 06')], goEvent: { session: PM_SESSION, event: GO_EVENT, rows: ['02'] } } as Partial<FreshInput>);
    expect(pick.stdout).toContain('Launch (auto, unattended): none');
    expect(pick.stdout).toMatch(/Dropped from Auto: \(CUL-2916\): PR-02 — its proof event \S+ is not an auto that confirms PR-02/);
    expect(pick.stdout).toMatch(/ {2}Auto: none/); // the pick this run answers confirms nothing either
    const other = run({ openers: { [PM_SESSION]: [opened('/dispatch Engines v3')] } });
    expect(other.stdout).toContain('Launch (auto, unattended): none');
    expect(other.stdout).toMatch(/Dropped from Auto: \(CUL-2916\): PR-02 — its session session_01PmTypedDispatcher did not open with/);
    expect(other.stdout).toMatch(/ {2}Auto: none/);
  });
});
