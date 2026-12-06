// A child on a permission prompt is put in front of the PM (CUL-2903), replayed on the
// 2026-11-22 shape: `blocked`, `needs_action: "Approve or deny Bash"`, no wake sent.

import type { Launch } from './plan.ts';
import { findPrompts, promptLine, type PromptInput } from './permission.ts';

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
  });

  it('a permission prompt is listed even after the child sent a stop: the stop is not the dialog', () => {
    const wakes = [{ session: S, kind: 'stopped' as const, reason: 'waiting on PM merge', at: '2026-11-22T15:30:00Z' }];
    expect(findPrompts(base({ wakes }))).toHaveLength(1);
  });

  it('an idle child with a permission prompt is listed too (review_ready reads the same)', () => {
    expect(findPrompts(base({ sessions: { [S]: 'review_ready' } }))[0]?.kind).toBe('permission');
  });

  it('a working child has answered it; a gone one cannot be answered', () => {
    expect(findPrompts(base({ sessions: { [S]: 'working' } }))).toEqual([]);
    expect(findPrompts(base({ sessions: {} }))).toEqual([]);
  });

  it('no needs_action, nothing listed', () => {
    expect(findPrompts(base({ needsAction: { [S]: null } }))).toEqual([]);
    expect(findPrompts(base({ needsAction: { [S]: '   ' } }))).toEqual([]);
  });

  it('blocked on an unknown wording with no stop sent is listed, loud', () => {
    expect(findPrompts(base({ needsAction: { [S]: 'Choose an option' } }))[0]?.kind).toBe('blocked');
  });

  it('blocked on an unknown wording after its own stop is the stop, already in the digest', () => {
    const wakes = [{ session: S, kind: 'stopped' as const, reason: 'plan go', at: '2026-11-22T15:30:00Z' }];
    expect(findPrompts(base({ needsAction: { [S]: 'Reply go' }, wakes }))).toEqual([]);
  });

  it('another project\'s child is not this dispatcher\'s', () => {
    expect(findPrompts(base({ alias: 'App Store 1.2.0' }))).toEqual([]);
  });

  it('a relaunched row reads only its newest session once', () => {
    const old: Launch = { ...LAUNCH, at: '2026-11-22T14:00:00Z' };
    expect(findPrompts(base({ launches: [old, LAUNCH] }))).toHaveLength(1);
  });

  it('with no title read, the session id stands in', () => {
    expect(findPrompts(base({ titles: undefined }))[0]?.title).toBe(S);
  });
});
