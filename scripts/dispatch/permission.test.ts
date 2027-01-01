// A child on a permission prompt is put in front of the PM (CUL-2903), replayed on the
// 2026-11-22 shape: `blocked`, `needs_action: "Approve or deny Bash"`, no wake sent.

import type { Launch } from './plan.ts';
import { askedAfter, findPrompts, isPast, promptLine, unread, type PromptInput } from './permission.ts';

const S = 'session_01PR15';
const LAUNCH: Launch = { project: 'Workflow v2', row: '15', issue: 'CUL-2880', session: S, branch: 'claude/workflow-v2-pr15-11221500', at: '2026-11-22T15:00:00Z' };

const base = (over: Partial<PromptInput> = {}): PromptInput => ({
  alias: 'Workflow v2',
  launches: [LAUNCH],
  sessions: { [S]: 'blocked' },
  needsAction: { [S]: 'Approve or deny Bash' },
  titles: { [S]: 'Workflow v2 PR-15' },
  wakes: [],
  ...over,
});

describe('a child on a permission prompt', () => {
  it('2026-11-22: blocked on "Approve or deny Bash" is listed with its title', () => {
    expect(findPrompts(base())).toEqual([
      { row: 'PR-15', session: S, title: 'Workflow v2 PR-15', needsAction: 'Approve or deny Bash', kind: 'permission' },
    ]);
  });

  it('the line names the row, the words, the title and the session', () => {
    expect(promptLine(findPrompts(base())[0])).toBe(`PR-15 — a permission prompt: "Approve or deny Bash" in "Workflow v2 PR-15" (${S}); open that session and answer it`);
    expect(promptLine(findPrompts(base({ needsAction: {} }))[0])).toBe(`PR-15 — blocked: "(none read)" in "Workflow v2 PR-15" (${S}); open that session and answer it`);
  });

  // The session may not apply it, so the PM typed the number there and nothing happened.
  it.each(['Ready for apply 134', 'The migration is ready', 'waiting on PM merge'])('a session that waits with %j, on a database change, is answered in the dispatcher\'s chat', (words) => {
    const line = (applies: PromptInput['applies']) => promptLine(findPrompts(base({ needsAction: { [S]: words }, applies }))[0]);
    expect(line({ 'PR-15': ['134'] })).toBe(`PR-15 — waits for "apply 134", typed here and not in its own session: "${words}" in "Workflow v2 PR-15" (${S})`);
    expect(line({ 'PR-15': ['134', '135'] })).toContain('waits for "apply 134", then "apply 135", typed here');
    // Applied already, or another row's to apply.
    const none: PromptInput['applies'][] = [{ 'PR-15': [] }, { 'PR-14': ['134'] }, undefined];
    for (const applies of none) {
      expect(line(applies)).toBe(`PR-15 — blocked: "${words}" in "Workflow v2 PR-15" (${S}); open that session and answer it`);
      expect(findPrompts(base({ needsAction: { [S]: words }, applies }))[0]).not.toHaveProperty('applies');
    }
  });

  // Told to type "apply 134", the PM would have put a change live that its own session held back.
  it.each(['do not apply yet, privacy review short of PASS', 'Type merge when you are happy', 'should the migration drop the old column?'])('one that waits with %j is answered in its own session, and the number is typed here', (words) => {
    const line = (applies: PromptInput['applies']) => promptLine(findPrompts(base({ needsAction: { [S]: words }, applies }))[0]);
    expect(line({ 'PR-15': ['134', '135'] })).toBe(`PR-15 — blocked: "${words}" in "Workflow v2 PR-15" (${S}); open that session and answer it. "apply 134", then "apply 135" itself is typed here, never there`);
    expect(line(undefined)).toMatch(/; open that session and answer it$/);
  });

  it('one that asks something else, or sits on a dialog, is answered in its own, whatever its row has to apply', () => {
    for (const words of ['Should the label be shorter?', 'Approve or deny apply_migration']) expect(promptLine(findPrompts(base({ needsAction: { [S]: words }, applies: { 'PR-15': ['134'] } }))[0])).toMatch(/; open that session and answer it$/);
  });

  // The word "migration" made it ready to apply, and the PM was told to type the number for a question.
  it.each(['Should the migration drop the old column?', 'Migration 134: which default', 'Apply it now, or wait for the cut', 'Decide whether the migration backfills'])('a question about the database change is answered in its own: %j', (words) => {
    const line = (applies: string[]) => promptLine(findPrompts(base({ needsAction: { [S]: words }, applies: { 'PR-15': applies } }))[0]);
    const asked = `PR-15 — blocked: "${words}" in "Workflow v2 PR-15" (${S}); open that session and answer it`;
    expect(line(['134', '135'])).toBe(`${asked}. "apply 134", then "apply 135" itself is typed here, never there`);
    expect(line([])).toBe(asked);
  });

  it.each(['Approve or deny Bash', ' approve or deny mcp__linear__save_issue\n', 'Approve or deny Edit: the plan is on the issue'])('%j is a permission prompt', (words) => {
    expect(findPrompts(base({ needsAction: { [S]: words } }))[0]?.kind).toBe('permission');
  });

  // Any of four words once made a prompt, and a session asking about a spec stopped its project.
  it.each([
    'Do you approve the one-line edit to the spec?', 'Approve Bash', 'deny, or say what to change', 'Bash needs your permission', 'Choose A or B, or approve or deny both', 'The push is ready.\nApprove or deny Bash',
  ])('%j is a question: it is listed, and it is no dialog', (words) => {
    expect(findPrompts(base({ needsAction: { [S]: words } }))[0]?.kind).toBe('blocked');
  });

  it('a permission prompt is listed even after the child sent a stop: the stop is not the dialog', () => {
    const wakes = [{ session: S, kind: 'stopped' as const, reason: 'waiting on PM merge', at: '2026-11-22T15:30:00Z' }];
    expect(findPrompts(base({ wakes }))).toHaveLength(1);
  });

  it('an idle child with a permission prompt is listed too (review_ready reads the same)', () => {
    expect(findPrompts(base({ sessions: { [S]: 'review_ready' } }))[0]?.kind).toBe('permission');
  });

  it('a working child has answered it; a gone one cannot be answered', () => {
    for (const b of ['working', 'gone'] as const) expect(findPrompts(base({ sessions: { [S]: b } }))).toEqual([]);
  });

  // A session missing from the facts once read as closed, minutes after it was launched.
  it('one whose state nobody read may be on it: listed by the dialog\'s own words, and by no others', () => {
    expect(findPrompts(base({ sessions: {} }))[0]?.kind).toBe('permission');
    for (const words of ['Run command?', null]) expect(findPrompts(base({ sessions: {}, needsAction: { [S]: words } }))).toEqual([]);
  });

  it('blocked with no needs_action is still listed: blocked on something unread', () => {
    for (const nothing of [null, '   ']) expect(findPrompts(base({ needsAction: { [S]: nothing } }))[0]).toMatchObject({ kind: 'blocked', needsAction: '(none read)' });
  });

  it('idle with no needs_action, nothing listed', () => {
    expect(findPrompts(base({ sessions: { [S]: 'review_ready' }, needsAction: { [S]: null } }))).toEqual([]);
    expect(findPrompts(base({ sessions: { [S]: 'review_ready' }, needsAction: { [S]: 'Choose an option' } }))).toEqual([]);
  });

  it('blocked on an unknown wording is listed, loud', () => {
    expect(findPrompts(base({ needsAction: { [S]: 'Run command?' } }))[0]?.kind).toBe('blocked');
  });

  it('an earlier stop never hides a dialog opened since (it predates the dialog)', () => {
    const wakes = [{ session: S, kind: 'stopped' as const, reason: 'plan posted', at: '2026-11-22T15:30:00Z' }];
    expect(findPrompts(base({ needsAction: { [S]: 'Run command?' }, wakes }))[0]?.kind).toBe('blocked');
  });

  it('a launched child missing from needsAction is named as not read, never read as "none"', () => {
    // Once, however often it was launched; a launch with no session and another project's are nobody's to read.
    const launches = [LAUNCH, LAUNCH, { ...LAUNCH, session: undefined }, { ...LAUNCH, project: 'Links', session: 'session_01Links' }];
    const named = (sessions: PromptInput['sessions'], needsAction: PromptInput['needsAction'] = {}) => unread({ alias: 'Workflow v2', launches, sessions, needsAction });
    expect(named({ [S]: 'blocked' }, { [S]: null })).toEqual([]);
    // Idle in any way, or in a state nobody read, it may sit on one. Working or gone, no answer would be used.
    // Strict: `toEqual` lets a trailing `undefined` pass, and that is the launch with no session.
    for (const b of ['blocked', 'review_ready', 'completed', 'failed'] as const) expect(named({ [S]: b })).toStrictEqual([S]);
    expect(named({})).toStrictEqual([S]);
    for (const b of ['working', 'gone'] as const) expect(named({ [S]: b })).toEqual([]);
  });

  it('another project\'s child is not this dispatcher\'s', () => {
    expect(findPrompts(base({ alias: 'App Store 1.2.0' }))).toEqual([]);
  });

  it('a session launched twice is listed once, under its newest row', () => {
    const old: Launch = { ...LAUNCH, row: '14', at: '2026-11-22T14:00:00Z' };
    expect(findPrompts(base({ launches: [old, LAUNCH] })).map((p) => p.row)).toEqual(['PR-15']);
  });

  it('one session at work, or listed twice, hides no older one that waits', () => {
    const T = 'session_01PR14';
    const older: Launch = { ...LAUNCH, row: '14', session: T, at: '2026-11-22T14:00:00Z' };
    const rows = (launches: Launch[], newer: 'working' | 'blocked') => findPrompts(base({ launches, sessions: { [S]: newer, [T]: 'blocked' }, needsAction: { [S]: 'Approve or deny Bash', [T]: 'Approve or deny Edit' } })).map((p) => p.row);
    expect(rows([older, LAUNCH], 'working')).toEqual(['PR-14']);
    expect(rows([older, LAUNCH, LAUNCH], 'blocked')).toEqual(['PR-15', 'PR-14']);
  });

  it('with no title read, the session id stands in', () => {
    expect(findPrompts(base({ titles: undefined }))[0]?.title).toBe(S);
  });
});

// CUL-3228: PR-01 merged, its session stopped on a question, and the Board said "Needs you: nothing".
describe('a question asked after its row merged', () => {
  const asked = (over: Partial<Parameters<typeof askedAfter>[0]> = {}) => askedAfter({ launches: [LAUNCH], sessions: { [S]: 'review_ready' }, needsAction: { [S]: 'Needs your ruling: A or B?' }, titles: { [S]: 'The label' }, ...over });

  it('is named, by its own words or by the title it waits under', () => {
    expect(asked()).toEqual({ asked: [{ row: 'PR-15', session: S, title: 'The label', asks: 'Needs your ruling: A or B?' }], unread: [] });
    expect(asked({ needsAction: {}, titles: { [S]: 'Needs you · ruling · Fixture PR-15' } }).asked).toMatchObject([{ asks: 'it does not say what' }]);
    expect(asked({ sessions: { [S]: 'completed' }, titles: undefined }).asked).toMatchObject([{ title: S }]);
    expect(asked({ launches: [LAUNCH, LAUNCH] }).asked).toHaveLength(1);
    // Its own row has merged, so a merge it waits for is another one.
    expect(asked({ needsAction: { [S]: 'waiting for your merge' } }).asked).toHaveLength(1);
  });

  // CUL-3703: "type `apply 140` in dispatch" stood on the Board a day after 140 was applied.
  it.each<[string, boolean]>([
    ['merge #1955', true], ['Type `merge 1955`', true], ['waiting on your merge 1955 once its checks are green', true], ['type `apply 140` in dispatch', true],
    ['type `apply 140`, then merge', true], ['type `apply 140` and pick A or B', false],
    ['merge #1956', false], ['type `apply 141` in dispatch', false], ['waiting for your merge', false], ['', false],
    ['merge #1955, and should the label be shorter?', false], ['#1955 merged. A or B?', false], ['do not merge 1955 yet', false],
  ])('%j is over once that merge and that apply are done: %s', (words, over) => {
    expect(isPast(words, { merged: [1955], applied: ['140'] })).toBe(over);
    expect(isPast(words)).toBe(false);
  });

  it('what is over is asked by nobody, in its words, in its title or as a prompt', () => {
    const since = { merged: [1955] };
    const old = { needsAction: { [S]: null }, titles: { [S]: 'Needs you · merge #1955 · Fixture PR-15' } };
    expect(asked({ ...old, since })).toEqual({ asked: [], unread: [] });
    expect(asked(old).asked).toHaveLength(1);
    expect(asked({ ...old, needsAction: { [S]: 'merge #1955' }, since })).toEqual({ asked: [], unread: [] });
    // Its own words are read whatever the title says, and one nobody read is still said.
    expect(asked({ ...old, needsAction: { [S]: 'A or B?' }, since }).asked).toMatchObject([{ asks: 'A or B?' }]);
    expect(asked({ ...old, needsAction: {}, since })).toEqual({ asked: [], unread: [S] });
    expect(findPrompts(base({ needsAction: { [S]: 'merge #1955' }, since }))).toEqual([]);
    expect(findPrompts(base({ needsAction: { [S]: 'merge #1955' } }))).toHaveLength(1);
  });

  it('a title with no words under it is over once the session has sent its last wake', () => {
    const wake = (kind: 'stopped' | 'merged' | 'done', at = '2026-11-22T16:00:00Z') => ({ session: S, kind, at });
    const old = { needsAction: { [S]: null }, titles: { [S]: 'Needs you · ruling · Fixture PR-15' } };
    expect(asked({ ...old, wakes: [wake('merged')] })).toEqual({ asked: [], unread: [] });
    // `done` can leave its pull request to the PM, and a title can name a merge that is still to come.
    const next = { ...old, titles: { [S]: 'Needs you · merge #1999 · Fixture PR-15' }, since: { merged: [1955] } };
    expect(asked({ ...next, wakes: [wake('merged')] }).asked).toHaveLength(1);
    for (const wakes of [[wake('done')], [wake('stopped')], [wake('merged'), wake('stopped', '2026-11-22T17:00:00Z')], [{ ...wake('done'), session: 'session_01Other' }]]) expect(asked({ ...old, wakes }).asked).toHaveLength(1);
    expect(asked({ ...old, sessions: { [S]: 'blocked' }, wakes: [wake('merged')] }).asked).toHaveLength(1);
    expect(asked({ ...old, needsAction: {}, wakes: [wake('merged')] }).asked).toHaveLength(1);
    expect(asked({ needsAction: { [S]: 'A or B?' }, wakes: [wake('merged')] }).asked).toHaveLength(1);
  });

  it('one that asks nothing, is at work or is gone is not', () => {
    for (const none of [null, undefined, ' ']) expect(asked({ needsAction: { [S]: none } })).toEqual({ asked: [], unread: [] });
    for (const b of ['working', 'gone'] as const) expect(asked({ sessions: { [S]: b } })).toEqual({ asked: [], unread: [] });
  });

  it('one nobody read is said, never taken for one that asks nothing', () => {
    expect(asked({ needsAction: {} })).toEqual({ asked: [], unread: [S] });
    expect(asked({ needsAction: { [S]: null }, titles: undefined })).toEqual({ asked: [], unread: [S] });
    expect(asked({ sessions: {}, needsAction: {} })).toEqual({ asked: [], unread: [S] });
    expect(asked({ sessions: {}, titles: { [S]: 'Needs you · ruling' } }).asked).toHaveLength(1);
  });
});
