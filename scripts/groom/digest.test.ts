// The weekly digest of team calls: by class, the option not taken, and reversals (CUL-2886).
// Moved from guards/groomWeekly.test.ts when the pass around it was rebuilt (CUL-3355); the
// calls are real ones off the board.

import { isReversed, lastHumanAt, parseTeamCall, renderDigest, type TeamCallFact } from './digest.ts';

const NOW = '2026-12-12T12:00:00.000Z';
const CALL_926: TeamCallFact = {
  issue: 'CUL-926',
  at: '2026-12-06T19:42:07.436Z',
  body: "**Team call** — Dir. of Engineering lens. Clause 6 reads `deploy-manifest.json`'s `holds`, not a `pending` status: the per-function deployed/pending ledger the spec names was removed by CUL-1147. Option not taken: reconstructing the old ledger from git history, which would test a file nothing writes any more. A red deploy run stays a step 3 report line, as the skill already says.\n\n— session 2026-12-06-workflow-v2-pr21a",
  labels: ['Area: AI infra'],
  files: ['scripts/groom/predicates.ts'],
  replies: [],
};
const CALL_2994: TeamCallFact = {
  issue: 'CUL-2994',
  at: '2026-12-06T15:43:13.431Z',
  body: '**Team call** — Dir. of Engineering lens. Rules 10 and 11 apply to a landing that today\'s lifted rules would hold. Option not taken: every landing needs a plan and a review line, which would hold every interactive `/wrap` docs PR that merges itself today. Nothing opens under this PR that is held today without its reviews.\n\n— session `session_01RLToCcCLumjoWcRi7KXp7m`',
  labels: ['Area: AI infra'],
  files: ['scripts/steward/selfMerge.ts'],
  replies: [],
};
const CALL_SKILL: TeamCallFact = {
  issue: 'CUL-888',
  at: '2026-12-10T09:00:00Z',
  body: '**Team call** (Designer). The empty state reads "Nothing logged yet today": inside nyx-voice, the copy pack\'s register. Not taken: "No logs yet". The PM can reverse this by replying here. — Designer lens, grooming pass 2026-10-09',
  labels: ['Area: Copy/Voice'],
  replies: [],
};

const reply = (body: string) => ({ at: '2026-12-06T00:00:00Z', replies: [{ createdAt: '2026-12-07T00:00:00Z', body }] });
const tenCalls = (reversed: number): TeamCallFact[] =>
  Array.from({ length: 10 }, (_, i) => ({ ...CALL_2994, issue: `CUL-${3100 + i}`, at: `2026-11-${String(16 + i).padStart(2, '0')}T12:00:00Z`, replies: i < reversed ? [{ createdAt: '2026-11-30T00:00:00Z', body: 'Reverse this.' }] : [] }));

describe('a team call is read whatever shape it was written in', () => {
  it('keeps the lens, the call and the option not taken', () => {
    expect(parseTeamCall(CALL_926.body)).toMatchObject({ lens: 'Dir. of Engineering', notTaken: 'reconstructing the old ledger from git history, which would test a file nothing writes any more' });
    expect(parseTeamCall(CALL_SKILL.body)).toMatchObject({ lens: 'Designer', notTaken: '"No logs yet"' });
    expect(parseTeamCall('**Team call** — Dir. of Engineering lens, session PR-44. The budget had room. Option not taken: trimming.').call).toBe('The budget had room.');
    expect(parseTeamCall('**Groomed · settle** **Team call** (Engineer). Keep one runner. Not taken: two runners.\n\nReply here to reverse it.')).toEqual({ lens: 'Engineer', call: 'Keep one runner.', notTaken: 'two runners' });
  });
});

describe('only a person reverses a call', () => {
  it.each([
    ['an agent signing on its last line', 'Carried.\n\n— /dispatch, session x', false],
    ['an agent signing in italics', 'Applied.\n\n*— Product Owner lens, grooming pass 2026-10-11*', false],
    ['an agent signing mid line', 'Left for the next step. — Product Owner lens, grooming run 2026-12-07', false],
    ['the PM', 'No, rebuild the ledger.', true],
    ['the PM, with a dash in the text', 'No — do the other one.', true],
  ])('%s', (_, body, reversed) => expect(isReversed(reply(body))).toBe(reversed));
  it('and what an agent wrote is not a person’s last word', () => {
    expect(lastHumanAt([{ createdAt: '2026-12-01T00:00:00Z', body: 'Do it.' }, { createdAt: '2026-12-05T00:00:00Z', body: 'Done.\n\n— session x' }])).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('the digest', () => {
  it('lists the week by class, and leaves older calls to the four week line', () => {
    const d = renderDigest({ now: NOW, teamCalls: [CALL_926, CALL_SKILL, { ...CALL_2994, at: '2026-12-01T00:00:00Z' }] });
    expect(d).toContain('— 2 logged, 0 reversed.');
    expect(d).toMatch(/\*\*engineering\*\* \(1\)\n- CUL-926 \(Dir\. of Engineering\): Clause 6 reads/);
    expect(d).toMatch(/\*\*copy\*\* \(1\)\n- CUL-888 \(Designer\): .* · not taken: "No logs yet"/);
    expect(d).toContain('**Reversals, last four weeks:** engineering 0 of 2 · copy 0 of 1');
  });
  it('sends a class back to the PM over 10% reversed, not at it', () => {
    expect(renderDigest({ now: NOW, teamCalls: tenCalls(2) })).toContain('engineering calls return to kept: the PM reversed 2 of 10 (20%)');
    expect(renderDigest({ now: NOW, teamCalls: tenCalls(1) })).not.toContain('return to kept');
  });
  it('says so when there were none', () => expect(renderDigest({ now: NOW, teamCalls: [] })).toContain('No team calls logged this week.'));
});
