// A fixture sitting (CUL-2878): four issues as a saved read of the `Waiting on PM` label
// returns them, in the brief shape PR-19 wrote (CUL-2868), plus three the sheet must leave
// off. The briefs are shortened from real ones; the issue ids are invented (CUL-9xxx) so
// a fixture can never be applied to a real issue by mistake.

import { hashOf, type IssueRead, type Tap } from '../sheet.ts';

const brief = (deciding: string, opts: string[]) =>
  ['**Decision brief** (CUL-2868 · PR-19)', '', `**Deciding:** ${deciding}`, '', '**Options:**', ...opts, '', '**Consequence:** unseats none.', '', '**Forecast:** 1 row.'].join('\n');

export const ISSUES: IssueRead[] = [
  {
    id: 'CUL-9001',
    title: 'An ongoing symptom that is rising, but not the steepest rise, never gets the firm ask',
    labels: ['Live harm', 'Waiting on PM'],
    comments: [
      { id: 'old-brief', createdAt: '2026-11-01T10:00:00Z', body: brief('an older framing', ['- (a) **Recommended:** old', '- (b) other']) },
      {
        id: 'c-9001',
        createdAt: '2026-11-22T13:22:39Z',
        body: brief('whether an ongoing symptom that is getting worse gets the firm ask even when another symptom is rising faster.', [
          '- (a) **Recommended:** any ongoing sign that passes the getting-worse test lends its card the firm ask. *Why:* the ask answers to this sign.',
          '- (b) The same, on the looser rise test. Strictly louder.',
          '- (c) Leave it: only the steepest rise lends the firm ask.',
        ]),
      },
      { id: 'r-9001', parentId: 'c-9001', createdAt: '2026-11-22T13:23:09Z', body: '**Isolated review** (adversarial-reviewer) · verdict: HOLDS WITH CAVEAT\n\n- Tried: ...' },
    ],
  },
  {
    id: 'CUL-9002',
    title: 'The AI consent door lets photos and questions out when the phone cannot read the answer',
    labels: ['Live harm', 'Waiting on PM', 'Area: Privacy/RLS'],
    comments: [
      {
        id: 'c-9002',
        createdAt: '2026-11-22T13:19:12Z',
        body: brief('whether the phone keeps stopping when it cannot read the owner\'s consent answer.', [
          '- (a) **Recommended:** keep the phone stopping for good. *Why:* the second lock costs one "try again".',
          '- (b) Let the two label photo doors go ahead again.',
          '- (c) Let every door go ahead and rely on the server alone.',
          '- (d) Also re-read the answer before every send.',
        ]),
      },
    ],
  },
  {
    id: 'CUL-9003',
    title: 'Decide whether the staging database comes before 1.2.0',
    labels: ['Waiting on PM', 'Area: CI/Build'],
    comments: [
      {
        id: 'c-9003',
        createdAt: '2026-11-20T09:00:00Z',
        body: brief('whether a staging database ships before 1.2.0 (a persona conflict: the lenses disagree, so no recommendation).', ['- (a) Staging first.', '- (b) No staging; keep the production gate.']),
      },
    ],
  },
  {
    id: 'CUL-9004',
    title: 'Widget Meals tile counts a refused meal as a meal',
    labels: ['Live harm', 'Waiting on PM'],
    comments: [
      {
        id: 'c-9004',
        createdAt: '2026-11-22T13:10:00Z',
        body: brief('what the widget\'s Meals tile shows for a refused meal.', ['- (a) **Recommended:** count only meals eaten.', '- (b) Show refused meals beside the count.']),
      },
    ],
  },
  // Left off: a design round, a round of several rulings, and an issue with no brief.
  { id: 'CUL-9101', title: 'The vomit engine, 10x (discovery)', labels: ['Gate: design', 'Gate: clinical', 'Waiting on PM'], comments: [] },
  { id: 'CUL-9102', title: 'Reintroduction round 1: eleven calls before the spec (decision round)', labels: ['Waiting on PM'], comments: [] },
  { id: 'CUL-9103', title: 'PM device script: every on-phone check in one run', labels: ['Gate: device', 'Waiting on PM'], comments: [] },
];

// The brief id a tap is bound to: the comment id and the hash of its text.
export const briefIdOf = (issue: string) => {
  const c = ISSUES.find((i) => i.id === issue)?.comments.find((x) => x.id === `c-${issue.slice(4)}`);
  if (!c) throw new Error(`no brief for ${issue}`);
  return `${c.id}:${hashOf(c.body)}`;
};

// The PM's taps for this sitting, as the page stores them.
export const TAPS: Tap[] = [
  { issue: 'CUL-9001', option: 'a', at: '2026-11-29T09:00:00Z', confirmedAt: '2026-11-29T09:00:04Z', briefId: briefIdOf('CUL-9001') },
  { issue: 'CUL-9002', option: 'b', at: '2026-11-29T09:01:00Z', confirmedAt: '2026-11-29T09:01:03Z', briefId: briefIdOf('CUL-9002') },
  { issue: 'CUL-9004', option: 'a', at: '2026-11-29T09:02:00Z', confirmedAt: '2026-11-29T09:02:02Z', briefId: briefIdOf('CUL-9004') },
];
