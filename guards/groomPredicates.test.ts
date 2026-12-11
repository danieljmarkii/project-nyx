// The groomer's write predicates, proven by mutation (CUL-926; docs/workflow-retro-2026-09.md §4 Q2).
//
// WHY THIS FILE EXISTS. The close and stale rules lived as prose in the groomer skill, and two of
// its detectors never fired for as long as they existed (CUL-921). `scripts/groom/predicates.ts`
// holds them as code; this file proves each one three ways:
//
//   1. REAL-BOARD FIXTURES. Every case is a real issue, PR, branch or manifest as the board held
//      it, cited by id. Where a case had to be isolated (one clause refusing, the rest passing),
//      it is the real eligible record (CUL-3001 / #1663) with ONE real fact from another issue
//      added, and the comment names that issue.
//   2. LIVENESS. Every detector fires at least once on an unmodified real fixture. A detector that
//      cannot fire on the real board is indistinguishable from a clean board (CUL-921, L7).
//   3. MUTATION (C-18). Each clause has a mutant: an exact string replaced in the REAL source,
//      transpiled and evaluated in memory (nothing is written to the tree). The mutant must turn
//      its case red. A mutant whose anchor no longer matches exactly once fails: fix the mutant,
//      never drop it.
//
// Verdicts are asserted by REASON, never by a bare boolean: CUL-921's headline test stayed green
// when the source was reverted, because it asserted only an exit code.

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

import { createFixtureRoot, removeFixtureRoot } from './fixtureRoot';
import * as real from '../scripts/groom/predicates';
import type { ClaimFacts, CloseFacts, FieldChange } from '../scripts/groom/predicates';

const SRC_PATH = path.resolve(__dirname, '..', 'scripts', 'groom', 'predicates.ts');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');
type Mod = typeof real;

/** The real source with ONE exact string replaced, evaluated as a module. */
function mutant(from: string, to: string): Mod {
  const first = SRC.indexOf(from);
  if (first < 0 || SRC.indexOf(from, first + 1) >= 0) throw new Error(`mutant anchor must match exactly once: ${from}`);
  const text = SRC.slice(0, first) + to + SRC.slice(first + from.length);
  const js = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('exports', 'require', 'module', js)(mod.exports, require, mod);
  return mod.exports as unknown as Mod;
}

// ── Real-board fixtures ─────────────────────────────────────────────────────────────────────

/** The real 2026-10-11 holds (deploy-manifest.json at 1a978a193^, CUL-1810's consent hold). */
const HOLDS_2026_10_11: Record<string, unknown> = Object.fromEntries(
  ['analyze-stool', 'analyze-vomit', 'ask', 'extract-food-from-photo', 'extract-medication-from-photo', 'generate-signal'].map((f) => [
    f,
    { ref: 'CUL-552', since: '2026-10-11' },
  ]),
);

/** CUL-3001, closed by #1663 (bf0d629). Its own claim names #1663's head branch. Read as the
 *  residual case: the attachment exists and the state was never set. Eligible. */
const CUL_3001: CloseFacts = {
  id: 'CUL-3001',
  description:
    'TL;DR — plain English: The rule that parks rare findings before a project ships lets a regression through only when its text says so ("regress", a Regression label, or a reviewer\'s `Origin: diff`).\nDirection: QUIET\n\n---\n\n**Why:** found by the second adversarial pass on [CUL-2996](<https://linear.app/projectnyx/issue/CUL-2996>) (PR-40).\n\n**Fix shape:** have the child\'s filing bullet ask for `Origin: diff`. Live: the sort runs on every dispatch.\n\n**Blocks:** —',
  labels: ['Live harm', 'Area: AI infra'],
  openSubIssues: 0,
  claimBranches: ['claude/workflow-v2-adhoc-12060938'],
  prs: [
    {
      number: 1663,
      merged: true,
      mergeCommitSha: 'bf0d629729b944f0070cb188d12feb82c020c834',
      title: "Workflow v2: the ship bar's gate passes a regression or a normal week whatever its words (CUL-3001)",
      body: "## What changed and why\nThe ship bar's likelihood gate (`rareTrigger`, `scripts/dispatch/sort.ts`) parked a harm finding as rare unless its own text said \"regress\".",
      headRef: 'claude/workflow-v2-adhoc-12060938',
      attached: true,
      onMain: 'yes',
    },
  ],
  holds: {},
};

/** CUL-919 on #829: the title range `CUL-919 … CUL-928` attached both endpoints; CUL-919 was
 *  never started, so no claim names #829's branch and no keyword names it (retro §2 F6). */
const CUL_919: CloseFacts = {
  id: 'CUL-919',
  description: 'Filed by the workflow audit. **Blocks:** —',
  labels: [],
  openSubIssues: 0,
  claimBranches: [],
  prs: [
    {
      number: 829,
      merged: true,
      mergeCommitSha: '0006c41ea154bdb0ad2f2be7249a7133411f299c',
      title: 'Workflow audit: the backlog, Linear and the session rituals — five live defects, an ordered plan (CUL-919 … CUL-928)',
      body: 'Files CUL-919, CUL-920, CUL-921, CUL-922, CUL-923, CUL-924, CUL-925, CUL-926, CUL-927 and CUL-928.',
      headRef: 'claude/backlog-grooming-workflows-yemmkf',
      attached: true,
      onMain: 'yes',
    },
  ],
  holds: {},
};

/** CUL-926 on #829 after the range left the title and the attachments were deleted: named in
 *  the body only. The bare mention (CUL-803's measurement: a mention is not evidence). */
const CUL_926_BARE: CloseFacts = {
  ...CUL_919,
  id: 'CUL-926',
  description: 'Move the groomer\'s close/stale predicates into code. **Blocks:** the weekly Routine.',
  prs: [{ ...CUL_919.prs[0], title: 'Workflow audit: the backlog, Linear and the session rituals — five live defects, an ordered plan', attached: false }],
};

/** CUL-800, the incident-screen track parent, attached to #801 (its docs PR). An umbrella by its
 *  description: it names its three build children and four other issues. */
const CUL_800: CloseFacts = {
  id: 'CUL-800',
  description:
    'TL;DR — plain English: This parent stays open until the three build sub-issues (CUL-802 the route, CUL-803 the screen, CUL-804 the arrival) are done; CUL-801 blocks the first. Absorbs CUL-158. Sequence after CUL-788. Adjacent to CUL-143.',
  labels: [],
  openSubIssues: 0,
  claimBranches: ['claude/vomit-incident-routing-design-i37tl1'],
  prs: [
    {
      number: 801,
      merged: true,
      mergeCommitSha: 'd9ba8ea7f603326943df83b9e6aa27536d3a0e2d',
      title: 'docs: incident screen — mock rounds 1+2, requirements v1.0, session record (CUL-800)',
      body: '',
      headRef: 'claude/vomit-incident-routing-design-i37tl1',
      attached: true,
      onMain: 'yes',
    },
  ],
  holds: {},
};

/** CUL-552 on 2026-10-12: CUL-1834, CUL-1835 and CUL-1836 still open beneath it; its only
 *  attachment is #687, which never merged. */
const CUL_552: CloseFacts = {
  id: 'CUL-552',
  description: 'AI photo-analysis consent (App Review 5.1.2(i)): consent state, server-side gate, Settings toggle.',
  labels: [],
  openSubIssues: 3,
  claimBranches: [],
  prs: [
    {
      number: 687,
      merged: false,
      mergeCommitSha: null,
      title: 'App Store Launch project published to Linear — session record + tracker syncs',
      body: '',
      headRef: 'claude/app-store-submission-readiness-bix9m0',
      attached: true,
      onMain: 'unknown',
    },
  ],
  holds: {},
};

/** CUL-1810 the moment #1187 merged: its functions were held by its own consent hold, so merged
 *  was not live. The merged-but-not-deployed case. */
const CUL_1810: CloseFacts = {
  id: 'CUL-1810',
  description:
    '**Why:** PR 2 of 3 under CUL-552. A client gate never sees the server-side paths (`generate-signal` phrasing, `ask`, Ask\'s A8 photo reads), so enforcement lives in the Edge Functions. Photo read writes `read_disabled` (test mirrors `analyze-vomit/index.test.ts:67`).\n\n**Blocks:** PR 3 (client), the 1.2.0 cut (CUL-559) via CUL-552.',
  labels: ['Gate: privacy'],
  openSubIssues: 0,
  claimBranches: ['claude/gallant-meitner-70p26f'],
  prs: [
    {
      number: 1187,
      merged: true,
      mergeCommitSha: '02a6d459cd7aae925f763ad157eb7c000d5156bb',
      title: 'AI consent PR 2: the server-side consent gate (CUL-1810)',
      body: '',
      headRef: 'claude/gallant-meitner-70p26f',
      attached: true,
      onMain: 'yes',
    },
  ],
  holds: HOLDS_2026_10_11,
};

/** CUL-2895, the PM's device script: unchecked boxes, on the PM's queue, naming a dozen issues. */
const CUL_2895: CloseFacts = {
  id: 'CUL-2895',
  description:
    '## Any current build\n\n- [ ] **Offline swap and large text:** turn on airplane mode and do a reactive swap. [CUL-725](<https://linear.app/projectnyx/issue/CUL-725>)\n- [ ] **Consent recording:** record the consent flow and attach the video to [CUL-1848](<https://linear.app/projectnyx/issue/CUL-1848>).',
  labels: ['Gate: device', 'Waiting on PM'],
  openSubIssues: 0,
  claimBranches: [],
  prs: [],
  holds: {},
};

/** #1663's HEAD commit, the branch tip `claude/workflow-v2-adhoc-12060938`, is not on main: a
 *  squash merge never puts it there. Captured with `git merge-base --is-ancestor` on 2026-12-06:
 *  exit 1. The shape a gatherer reading `head.sha` instead of `merge_commit_sha` would hand in. */
const CUL_3001_HEAD_SHA: CloseFacts = {
  ...CUL_3001,
  prs: [{ ...CUL_3001.prs[0], mergeCommitSha: 'c004484671a5f29c67f9b48299ebafdf4fbb9a9b', onMain: 'no' }],
};

/** The same record read from a 50-commit shallow clone, where git cannot answer (CUL-921's
 *  measured clone depth; `preflight.sh` exists to stop this, and the predicate refuses anyway). */
const CUL_3001_SHALLOW: CloseFacts = { ...CUL_3001, prs: [{ ...CUL_3001.prs[0], onMain: 'unknown' }] };

const REAL_CLOSE: Record<string, CloseFacts> = {
  'CUL-3001': CUL_3001,
  'CUL-919 (#829)': CUL_919,
  'CUL-926 bare on #829': CUL_926_BARE,
  'CUL-800': CUL_800,
  'CUL-552': CUL_552,
  'CUL-1810': CUL_1810,
  'CUL-2895': CUL_2895,
  'CUL-3001 head sha': CUL_3001_HEAD_SHA,
  'CUL-3001 shallow': CUL_3001_SHALLOW,
};

/** CUL-847: the grooming pass set `In Review` at 15:10:04 (its signed comment at 15:10:08), and a
 *  session moved it to `Todo` on 2026-10-11. The pass may never set it back. */
const CUL_847_HISTORY: FieldChange[] = [
  { field: 'state', at: '2026-09-09T19:26:35.808Z', by: 'other' },
  { field: 'state', at: '2026-09-23T15:10:04.539Z', by: 'pass' },
  { field: 'state', at: '2026-10-11T22:28:20.700Z', by: 'other' },
];

const NOW = new Date('2026-09-12T12:00:00Z'); // the CUL-921 dry run's day

const claim = (branch: string, at: string) => ({ body: `**Claimed** — branch \`${branch}\`, ${at}, mode BUILD.`, createdAt: at });

/** The CUL-921 dry run's branches (docs/sessions/2026-09-12-groom-dead-detectors.md). The tips are
 *  the table's dates; the time of day is constructed. Cases spread from these (`{ ...A7_55D }`,
 *  an unreadable or malformed tip) are constructed from real shapes, and say so. */
const A7_55D: ClaimFacts = {
  labels: [],
  comments: [claim('claude/a7-ask-copy-safety-un7yd6', '2026-07-18T10:00:00Z')],
  openPrs: [],
  mergedPrs: [],
  branchTips: { 'claude/a7-ask-copy-safety-un7yd6': '2026-07-18T10:00:00Z' },
};
const TAP_19D: ClaimFacts = {
  ...A7_55D,
  comments: [claim('claude/44pt-tap-targets-capture-owortf', '2026-08-24T10:00:00Z')],
  branchTips: { 'claude/44pt-tap-targets-capture-owortf': '2026-08-24T10:00:00Z' },
};
/** CUL-847 on 2026-09-12: claim, then "Claim released … stays In Progress + Waiting on PM". */
const CUL_847_CLAIM: ClaimFacts = {
  labels: ['Waiting on PM'],
  comments: [
    claim('claude/vet-report-design-5rfosx', '2026-09-09T19:27:20Z'),
    {
      body: 'Draft PR carrying the mock: #815 (not attached on purpose). Claim released for this session; the issue stays `In Progress` + `Waiting on PM` until the briefs are ruled.',
      createdAt: '2026-09-09T20:02:25Z',
    },
  ],
  openPrs: [],
  mergedPrs: [],
  // The tip is the dry run's "2d" (2026-09-12 table), not a read commit time.
  branchTips: { 'claude/vet-report-design-5rfosx': '2026-09-10T00:00:00Z' },
};
/** CUL-425: no claim comment, weeks old, and its newest word is "blocked on the PM UI action". */
const CUL_425: ClaimFacts = {
  labels: [],
  comments: [
    { body: '**Status:** leaving **In Progress**, blocked on the PM UI action above; safe to mark **Done** the moment the setting is flipped.', createdAt: '2026-08-18T14:59:59Z' },
  ],
  openPrs: [],
  mergedPrs: [],
  branchTips: {},
};
/** CUL-847 on 2026-09-23: #815 open. */
const CUL_847_OPEN_PR: ClaimFacts = { ...CUL_847_CLAIM, openPrs: [815] };
/** CUL-3001 before its state was set: claim, release, #1663 merged. */
const CUL_3001_CLAIM: ClaimFacts = {
  labels: ['Live harm'],
  comments: [
    claim('claude/workflow-v2-adhoc-12060938', '2026-12-06T09:37:37Z'),
    { body: '**Claim released** by branch `claude/workflow-v2-adhoc-12060938` (2026-12-06T15:33Z).', createdAt: '2026-12-06T15:30:57Z' },
  ],
  openPrs: [],
  mergedPrs: [1663],
  branchTips: { 'claude/workflow-v2-adhoc-12060938': '2026-12-06T15:00:00Z' }, // constructed: before the 15:33 release
};
/** CUL-79 (B-084): migrated from the backlog, never claimed, never started. */
const CUL_79: ClaimFacts = {
  labels: [],
  comments: [],
  openPrs: [],
  mergedPrs: [],
  branchTips: {},
};

// ── 1. The cases ────────────────────────────────────────────────────────────────────────────

describe('closeEligible: the six clauses on the real board', () => {
  it('reads the real source (non-vacuity)', () => {
    expect(SRC).toContain('export function closeEligible');
    expect(mutant('const STALE_DAYS', 'const STALE_DAYS').closeEligible(CUL_3001).eligible).toBe(true);
  });

  it('closes the residual case: attached, claimed on its head branch, on main', () => {
    expect(real.closeEligible(CUL_3001)).toEqual({ eligible: true, reasons: [], pr: 1663, signal: 'claim-branch' });
  });

  it.each<[string, CloseFacts, string[]]>([
    ['the bare mention', CUL_926_BARE, ['no-merged-attachment']],
    ['the title range (F6)', CUL_919, ['no-second-signal']],
    ['the squash head, not on main', CUL_3001_HEAD_SHA, ['merge-not-on-main']],
    ['a shallow clone', CUL_3001_SHALLOW, ['merge-unverified']],
    ['the CUL-800 umbrella', CUL_800, ['names-other-issues']],
    ['open sub-issues', CUL_552, ['no-merged-attachment', 'open-sub-issues']],
    ['merged but not deployed', CUL_1810, ['names-other-issues', 'function-held']],
    ['the PM device script', CUL_2895, ['no-merged-attachment', 'names-other-issues', 'unchecked-box', 'waiting-on-pm']],
  ])('refuses %s, by reason', (_name, facts, reasons) => {
    expect(real.closeEligible(facts)).toEqual({ eligible: false, reasons, pr: null, signal: null });
  });

  it('a keyword is a second signal only when it names this exact id', () => {
    const pr = CUL_3001.prs[0];
    expect(real.hasClosingKeyword({ ...pr, body: 'Fixes CUL-3001.' }, 'CUL-3001')).toBe(true);
    expect(real.hasClosingKeyword({ ...pr, body: 'resolves: CUL-3001' }, 'CUL-3001')).toBe(true);
    expect(real.hasClosingKeyword({ ...pr, body: 'Fixes CUL-30011' }, 'CUL-3001')).toBe(false);
    expect(real.hasClosingKeyword({ ...pr, body: 'Follows CUL-3001' }, 'CUL-3001')).toBe(false);
    for (const w of ['close', 'closes', 'closed', 'closing', 'fix', 'fixes', 'fixed', 'fixing', 'resolve', 'resolves', 'resolved', 'resolving', 'complete', 'completes', 'completed', 'completing']) {
      expect(real.hasClosingKeyword({ ...pr, body: `${w} CUL-3001` }, 'CUL-3001')).toBe(true);
    }
  });

  it('a negated or compound keyword is not a signal (it errs toward a close)', () => {
    const pr = CUL_3001.prs[0];
    for (const b of ['This does not fix CUL-3001.', "It doesn't close CUL-3001.", 'It doesn’t close CUL-3001.', 'Merged without closing CUL-3001.', 'This cannot fix CUL-3001.', 'never resolves CUL-3001', 'A hot-fix CUL-3001 rider.']) {
      expect(real.hasClosingKeyword({ ...pr, body: b }, 'CUL-3001')).toBe(false);
    }
  });

  it('a held function is named only as a whole name', () => {
    const named = (d: string) => real.closeEligible({ ...CUL_3001, description: d, holds: { ask: {} } }).reasons;
    expect(named('Ask declines; the task is done.')).toEqual([]);
    expect(named('The `ask` function deflects.')).toEqual(['function-held']);
    expect(named('Edits ask-v2 only.')).toEqual([]);
  });
});

describe('staleClaim: step 4 on the real board', () => {
  it.each<[string, ClaimFacts, string]>([
    ['the 55-day branch', A7_55D, 'abandoned'],
    ['the 19-day branch', TAP_19D, 'abandoned'],
    ['CUL-847, released onto the PM', CUL_847_CLAIM, 'in-flight'],
    ['CUL-425, blocked on the PM and never claimed', CUL_425, 'blocked-on-pm'],
    ['CUL-847 with #815 open', CUL_847_OPEN_PR, 'in-review'],
    ['CUL-3001 with #1663 merged', CUL_3001_CLAIM, 'merged'],
    ['CUL-79, never claimed', CUL_79, 'never-claimed'],
  ])('%s', (_name, facts, shape) => {
    expect(real.staleClaim(facts, NOW).shape).toBe(shape);
  });

  it('a released claim past 14 days is blocked on the PM, never abandoned (CUL-847 on 2026-10-01)', () => {
    expect(real.staleClaim(CUL_847_CLAIM, new Date('2026-10-01T00:00:00Z')).shape).toBe('blocked-on-pm');
  });

  it('reads the newest claim, not the first', () => {
    const reclaimed: ClaimFacts = { ...A7_55D, comments: [...A7_55D.comments, ...TAP_19D.comments], branchTips: { ...A7_55D.branchTips, ...TAP_19D.branchTips } };
    expect(real.staleClaim(reclaimed, NOW).branch).toBe('claude/44pt-tap-targets-capture-owortf');
  });

  it('an unreadable tip is never abandoned: absence is not evidence', () => {
    expect(real.staleClaim({ ...A7_55D, branchTips: {} }, NOW).shape).toBe('claim-unreadable');
  });
});

describe('passMayWrite: the flip-back', () => {
  it('never re-writes a field a person moved after the pass set it (CUL-847)', () => {
    expect(real.passMayWrite(CUL_847_HISTORY, 'state')).toEqual({ may: false, reason: 'flipped-back' });
  });
  it('a field nobody moved back stays writable, and other fields are untouched', () => {
    expect(real.passMayWrite(CUL_847_HISTORY.slice(0, 2), 'state')).toEqual({ may: true, reason: null });
    expect(real.passMayWrite(CUL_847_HISTORY, 'priority')).toEqual({ may: true, reason: null });
  });
});

describe('isAncestorOfMain: git, not the API', () => {
  let root = '';
  afterEach(() => removeFixtureRoot(root));

  it('answers yes, no and unknown from a real repository', () => {
    root = createFixtureRoot('groom-predicates');
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=guard', '-c', 'user.email=guard@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'on main');
    const onMain = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'claude/side');
    git('commit', '-q', '--allow-empty', '-m', 'a squashed PR head');
    const side = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');

    expect(real.isAncestorOfMain(onMain, root, undefined, 'main')).toBe('yes');
    expect(real.isAncestorOfMain(side, root, undefined, 'main')).toBe('no');
    expect(real.isAncestorOfMain('deadbeefdeadbeef', root, undefined, 'main')).toBe('unknown');
    expect(real.isAncestorOfMain('--help', root, undefined, 'main')).toBe('unknown');
  });

  it('maps only exit 1 to no', () => {
    const exit = (status: number | null) => () => ({ status });
    expect(real.isAncestorOfMain('abc1234', '/', exit(0))).toBe('yes');
    expect(real.isAncestorOfMain('abc1234', '/', exit(1))).toBe('no');
    expect(real.isAncestorOfMain('abc1234', '/', exit(128))).toBe('unknown');
    expect(real.isAncestorOfMain('abc1234', '/', exit(null))).toBe('unknown');
  });
});

// ── 2. Liveness ─────────────────────────────────────────────────────────────────────────────

describe('liveness: every detector fires on an unmodified real fixture', () => {
  const ALL_REASONS: real.CloseReason[] = [
    'no-merged-attachment',
    'no-second-signal',
    'merge-not-on-main',
    'merge-unverified',
    'open-sub-issues',
    'names-other-issues',
    'unchecked-box',
    'waiting-on-pm',
    'function-held',
  ];

  it('each close refusal', () => {
    const fired = new Set(Object.values(REAL_CLOSE).flatMap((f) => real.closeEligible(f).reasons));
    expect([...fired].sort()).toEqual([...ALL_REASONS].sort());
  });

  it('the one stale write, and the flip-back', () => {
    expect(real.staleClaim(A7_55D, NOW).shape).toBe('abandoned');
    expect(real.passMayWrite(CUL_847_HISTORY, 'state').reason).toBe('flipped-back');
  });

  it('and the close itself, on a real record', () => {
    expect(Object.values(REAL_CLOSE).filter((f) => real.closeEligible(f).eligible)).toHaveLength(1);
  });
});

// ── 3. Mutation ─────────────────────────────────────────────────────────────────────────────

/** Isolated cases: the eligible CUL-3001 record with ONE real fact from another issue. Each is
 *  refused by exactly one clause, so killing that clause flips it to eligible. */
const ISO = {
  bareMention: { ...CUL_3001, prs: [{ ...CUL_3001.prs[0], attached: false }] }, // CUL-926 on #829
  rangeTitle: { ...CUL_3001, claimBranches: [] }, // CUL-919 on #829
  notOnMain: CUL_3001_HEAD_SHA,
  shallow: CUL_3001_SHALLOW,
  openSubs: { ...CUL_3001, openSubIssues: 3 }, // CUL-552's three open children
  umbrella: { ...CUL_3001, description: CUL_800.description.replace(/CUL-800/g, 'CUL-3001') }, // CUL-800
  unchecked: { ...CUL_3001, description: `${CUL_3001.description}\n\n- [ ] **Consent recording:** record the consent flow.` }, // CUL-2895
  waitingOnPm: { ...CUL_3001, labels: [...CUL_3001.labels, 'Waiting on PM'] }, // CUL-2895
  held: { ...CUL_3001, description: `${CUL_3001.description}\n\nThe fix lands in \`generate-signal\`.`, holds: HOLDS_2026_10_11 }, // CUL-1810
} satisfies Record<string, CloseFacts>;

describe('the isolated cases each fail exactly one clause', () => {
  it.each(Object.entries(ISO))('%s', (_name, facts) => {
    expect(real.closeEligible(facts).reasons).toHaveLength(1);
  });
});

type CloseMutant = [clause: string, from: string, to: string, facts: CloseFacts];

const CLOSE_MUTANTS: CloseMutant[] = [
  ['1 · the bare mention', '.filter((p) => p.merged && p.attached)', '.filter((p) => p.merged)', ISO.bareMention],
  ['1 · merged, not just attached', '.filter((p) => p.merged && p.attached)', '.filter((p) => p.attached)', { ...CUL_3001, prs: [{ ...CUL_3001.prs[0], merged: false }] }],
  ['1 · the second signal (F6)', '    .filter((x) => x.s !== null);', '    .filter(() => true);', ISO.rangeTitle],
  ['2 · not on main', "x.p.onMain === 'yes');", "x.p.onMain !== 'unknown');", ISO.notOnMain],
  ['2 · unverified refuses', "    else reasons.push('merge-unverified');", "    else pr = signalled[0].p.number;", ISO.shallow],
  ['3 · open sub-issues', "  if (f.openSubIssues === null || f.openSubIssues > 0) reasons.push('open-sub-issues');\n", '', ISO.openSubs],
  ['3 · uncounted children refuse', 'f.openSubIssues === null || ', '', { ...CUL_3001, openSubIssues: null }],
  ['3 · exactly two other ids is an umbrella', 'otherIssueIds(f.description, f.id).length >= 2', 'otherIssueIds(f.description, f.id).length >= 3', { ...CUL_3001, description: `${CUL_3001.description}\nAfter CUL-2994.` }],
  ['3 · the umbrella (CUL-800)', "  if (otherIssueIds(f.description, f.id).length >= 2) reasons.push('names-other-issues');\n", '', ISO.umbrella],
  ['3 · the umbrella threshold', 'otherIssueIds(f.description, f.id).length >= 2', 'otherIssueIds(f.description, f.id).length >= 99', ISO.umbrella],
  ['4 · the unchecked box', "  if (/^\\s*(?:>\\s*)*(?:[-*+]|\\d+[.)])\\s+\\[ \\]/m.test(f.description)) reasons.push('unchecked-box');\n", '', ISO.unchecked],
  ['4 · a numbered box', '(?:[-*+]|\\d+[.)])', '(?:[-*+])', { ...CUL_3001, description: `${CUL_3001.description}\n1. [ ] Consent recording.` }],
  ['4 · a quoted box', '(?:>\\s*)*', '', { ...CUL_3001, description: `${CUL_3001.description}\n> - [ ] Consent recording.` }],
  ['5 · Waiting on PM', "  if (f.labels.some((l) => labelKey(l) === 'waiting on pm')) reasons.push('waiting-on-pm');\n", '', ISO.waitingOnPm],
  ['5 · the label ignores case', "const labelKey = (l: string) => l.trim().toLowerCase();", 'const labelKey = (l: string) => l.trim();', ISO.waitingOnPm],
  ['6 · merged but not deployed', "  if (f.holds === null || Object.keys(f.holds).some(named)) reasons.push('function-held');\n", '', ISO.held],
  ['6 · an unread manifest refuses', 'f.holds === null || Object.keys(f.holds).some(named)', 'Object.keys(f.holds ?? {}).some(named)', { ...CUL_3001, holds: null }],
  ['2 · a null merge commit is not on main', "x.p.mergeCommitSha !== null && x.p.onMain === 'yes'", "x.p.onMain === 'yes'", { ...CUL_3001, prs: [{ ...CUL_3001.prs[0], mergeCommitSha: null }] }],
];

describe('mutation: every close clause is load-bearing', () => {
  it.each(CLOSE_MUTANTS)('killing clause %s turns its case red', (_clause, from, to, facts) => {
    expect(real.closeEligible(facts).eligible).toBe(false);
    expect(mutant(from, to).closeEligible(facts).eligible).toBe(true);
  });

  it('its own id is not another: killing that makes CUL-3001 an umbrella of itself', () => {
    const selfNamed = { ...CUL_3001, description: `${CUL_3001.description}\nThis is CUL-3001.` };
    expect(real.closeEligible(selfNamed).eligible).toBe(true);
    expect(mutant('  ids.delete(id);\n', '').closeEligible(selfNamed).reasons).toEqual(['names-other-issues']);
  });

  it('killing the negation guard lets "does not fix" close', () => {
    const negated = { ...CUL_3001, claimBranches: [], prs: [{ ...CUL_3001.prs[0], body: 'This does not fix CUL-3001.' }] };
    expect(real.closeEligible(negated).reasons).toEqual(['no-second-signal']);
    expect(mutant("(?<!(?:\\\\bnot|\\\\bnever|\\\\bwithout|\\\\bcannot|n['’]t)\\\\s{1,3})", '').closeEligible(negated).eligible).toBe(true);
  });

  it('killing the name boundary lets `task` stand for `ask`', () => {
    const f = { ...CUL_3001, description: 'The task is done.', holds: { ask: {} } };
    expect(real.closeEligible(f).eligible).toBe(true);
    expect(mutant('new RegExp(`(?<![\\\\w-])${escape(fn)}', 'new RegExp(`${escape(fn)}').closeEligible(f).eligible).toBe(false);
  });

  it('killing the keyword turns a keyword-only close red', () => {
    const keywordOnly = { ...CUL_3001, claimBranches: [], prs: [{ ...CUL_3001.prs[0], body: 'Fixes CUL-3001.' }] };
    expect(real.closeEligible(keywordOnly)).toMatchObject({ eligible: true, signal: 'keyword' });
    expect(mutant('const re = new RegExp(', 'return false; const re = new RegExp(').closeEligible(keywordOnly).eligible).toBe(false);
  });

  it('dropping the id boundary lets CUL-30011 close CUL-3001', () => {
    const near = { ...CUL_3001, claimBranches: [], prs: [{ ...CUL_3001.prs[0], body: 'Fixes CUL-30011.' }] };
    expect(real.closeEligible(near).reasons).toEqual(['no-second-signal']);
    expect(mutant('${escape(id)}(?!\\\\d)', '${escape(id)}').closeEligible(near).eligible).toBe(true);
  });
});

describe('mutation: the stale sort and the flip-back', () => {
  it.each<[string, string, string, ClaimFacts, Date, string]>([
    ['the 14-day tip date', 'ageDays <= STALE_DAYS', 'ageDays <= 99_999', A7_55D, NOW, 'abandoned'],
    ['blocked on the PM wins (CUL-425)', "  if (f.labels.some((l) => labelKey(l) === 'waiting on pm') || after.some((c) => PM_WAIT.test(c.body))) {", '  if (false) {', CUL_425, NOW, 'blocked-on-pm'],
    ['the released claim', ' || after.some((c) => RELEASED.test(c.body))) return', ') return', { ...CUL_3001_CLAIM, labels: [], mergedPrs: [] }, new Date('2027-01-06T00:00:00Z'), 'never-claimed'],
    ['the unreadable tip', "  if (ageDays === null) return { shape: 'claim-unreadable', branch, tip };\n", '', { ...A7_55D, branchTips: {} }, NOW, 'claim-unreadable'],
    ['the open PR', "  if (f.openPrs.length > 0) return { shape: 'in-review', ...none };\n", '', CUL_847_OPEN_PR, NOW, 'in-review'],
    ['the merged PR', "  if (f.mergedPrs.length > 0) return { shape: 'merged', ...none };\n", '', CUL_3001_CLAIM, new Date('2027-01-06T00:00:00Z'), 'merged'],
  ])('killing %s turns its case red', (_name, from, to, facts, now, shape) => {
    expect(real.staleClaim(facts, now).shape).toBe(shape);
    expect(mutant(from, to).staleClaim(facts, now).shape).not.toBe(shape);
  });

  it('a fresh claim on an old branch is in flight, and killing that reads it abandoned', () => {
    const resumed: ClaimFacts = { ...A7_55D, comments: [claim('claude/a7-ask-copy-safety-un7yd6', '2026-09-11T10:00:00Z')] };
    expect(real.staleClaim(resumed, NOW).shape).toBe('in-flight');
    expect(mutant('Math.max(tipMs, Date.parse(byTime[claimAt].createdAt) || 0)', 'tipMs').staleClaim(resumed, NOW).shape).toBe('abandoned');
  });

  it('a malformed tip is unreadable, and killing that reads it abandoned', () => {
    const garbled: ClaimFacts = { ...A7_55D, branchTips: { 'claude/a7-ask-copy-safety-un7yd6': 'not a date' } };
    expect(real.staleClaim(garbled, NOW).shape).toBe('claim-unreadable');
    expect(mutant('Number.isFinite(tipMs) ? ', 'tip !== null ? ').staleClaim(garbled, NOW).shape).toBe('abandoned');
  });

  it('only words AFTER the newest claim release it or hand it to the PM', () => {
    const early = { body: 'Claim released for this session; waiting on the PM.', createdAt: '2026-07-01T00:00:00Z' };
    const reclaimedAfter: ClaimFacts = { ...A7_55D, comments: [early, ...A7_55D.comments] };
    expect(real.staleClaim(reclaimedAfter, NOW).shape).toBe('abandoned');
    expect(mutant('const after = claimAt >= 0 ? byTime.slice(claimAt + 1) : byTime;', 'const after = byTime;').staleClaim(reclaimedAfter, NOW).shape).toBe('blocked-on-pm');
  });

  it('an en dash claim is still a claim', () => {
    const en: ClaimFacts = { ...A7_55D, comments: [{ body: '**Claimed** – branch `claude/a7-ask-copy-safety-un7yd6`, 2026-07-18.', createdAt: '2026-07-18T10:00:00Z' }] };
    expect(real.staleClaim(en, NOW).shape).toBe('abandoned');
    expect(mutant('[—–-]+\\s*branch', '[—-]+\\s*branch').staleClaim(en, NOW).shape).toBe('never-claimed');
  });

  it('killing the newest-claim rule reads the first claim', () => {
    const reclaimed: ClaimFacts = { ...A7_55D, comments: [...A7_55D.comments, ...TAP_19D.comments], branchTips: { ...A7_55D.branchTips, ...TAP_19D.branchTips } };
    expect(mutant('if (CLAIM.test(c.body)) claimAt = i;', 'if (CLAIM.test(c.body) && claimAt < 0) claimAt = i;').staleClaim(reclaimed, NOW).branch).toBe(
      'claude/a7-ask-copy-safety-un7yd6',
    );
  });

  it('the flip-back reads history in time order, whatever order it arrives in', () => {
    const shuffled = [CUL_847_HISTORY[2], CUL_847_HISTORY[0], CUL_847_HISTORY[1]];
    expect(real.passMayWrite(shuffled, 'state').may).toBe(false);
    expect(mutant('.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));', ';').passMayWrite(shuffled, 'state').may).toBe(true);
  });

  it('an unparseable time refuses the write', () => {
    const bad: FieldChange[] = [{ field: 'state', at: 'yesterday', by: 'pass' }];
    expect(real.passMayWrite(bad, 'state').may).toBe(false);
    expect(mutant("  if (history.some((h) => h.field === field && !Number.isFinite(Date.parse(h.at)))) return { may: false, reason: 'flipped-back' };\n", '').passMayWrite(bad, 'state').may).toBe(true);
  });

  it('killing the flip-back lets the pass re-write CUL-847', () => {
    expect(mutant(".some((h) => h.by === 'other');", '.some(() => false);').passMayWrite(CUL_847_HISTORY, 'state').may).toBe(true);
  });

  it('killing the exit-code map turns an unknown commit into a no', () => {
    expect(mutant("status === 1 ? 'no'", "status !== 0 ? 'no'").isAncestorOfMain('abc1234', '/', () => ({ status: 128 }))).toBe('no');
  });
});
