// The weekly grooming pass, proven by mutation (CUL-928; docs/workflow-retro-2026-09.md §5 step 6).
//
// `scripts/groom/weekly.ts` decides what the unattended weekly pass writes, what it counts and
// when it stops. This file proves each rule the same three ways as groomPredicates.test.ts:
//
//   1. REAL-BOARD FIXTURES. The standing issue's description and comment shapes, the queue items
//      and the team calls are copied from the board as it stood on 2026-12-06, cited by id.
//      Where a rule needed a case the board does not hold yet (five passes of history, a PM
//      reversal), the case says what was added to which real record.
//   2. EVERY WRITE IS ON THE STANDING ISSUE, and none is an attachment (CUL-719).
//   3. MUTATION (C-18). Each rule has a mutant: exact strings replaced in the REAL source,
//      transpiled and evaluated in memory (nothing is written to the tree). The mutant must turn
//      its case red. An anchor that no longer matches exactly once fails: fix the mutant.
//
// The kill criterion's mutants lead. It is the one unpaid addition in the audit, and the rule
// a later session is most tempted to tune: "Let it fire. Do not tune it."

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

import * as real from '../scripts/groom/weekly';
import type { QueueItem, StepReport, TeamCallFact, WeeklyFacts } from '../scripts/groom/weekly';

const SRC_PATH = path.resolve(__dirname, '..', 'scripts', 'groom', 'weekly.ts');
const KEPT_PATH = path.resolve(__dirname, '..', 'scripts', 'kept', 'kept.ts');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');
type Mod = typeof real;

/** The real source with each exact string replaced once, evaluated as a module. */
function mutant(...pairs: [string, string][]): Mod {
  let text = SRC;
  for (const [from, to] of pairs) {
    const first = text.indexOf(from);
    if (first < 0 || text.indexOf(from, first + 1) >= 0) throw new Error(`mutant anchor must match exactly once: ${from}`);
    text = text.slice(0, first) + to + text.slice(first + from.length);
  }
  text = text.replace("'../kept/kept.ts'", JSON.stringify(KEPT_PATH));
  const js = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('exports', 'require', 'module', js)(mod.exports, require, mod);
  return mod.exports as unknown as Mod;
}

// ── Real-board fixtures (2026-12-06) ────────────────────────────────────────────────────────

/** CUL-1962, the standing record, as the board held it (state Todo). */
const CUL_1962_DESCRIPTION = [
  '**TL;DR — plain English:** This is the one issue every backlog grooming pass reports to. Each pass posts its report as a comment here, instead of opening a new issue each time.',
  '',
  '---',
  '',
  '**Why:** the last record issue was dated ([CUL-719](<https://linear.app/projectnyx/issue/CUL-719>), the 2026-08-29 pass). It was closed by a PR attachment while its calls were open.',
  '',
  '**last_pass:** 2026-12-04 (attended pass; 72 proposals cancel on 2026-12-11)',
  '',
  "**carry_forward:** H1's fold (CUL-2677, CUL-2672) and H3 (clinical voice row 2 before the 1.2.0 cut). New: the 51 stale rows held from the prune; CUL-2921 has no project. [CUL-1083](<https://linear.app/projectnyx/issue/CUL-1083>)'s default (11-11) was never applied.",
  '',
  '**Blocks:** —',
].join('\n');

const NOW = '2026-12-13T01:43:00Z';

/** Every finding step, all candidates read: the shape of a complete pass with nothing found. */
const cleanSteps = (): StepReport[] => real.STEP_ORDER.map(({ step }) => ({ step, candidates: 3, read: 3, findings: [] }));

const facts = (over: Partial<WeeklyFacts> = {}): WeeklyFacts => ({
  now: NOW,
  standing: { id: 'CUL-1962', stateType: 'unstarted', description: CUL_1962_DESCRIPTION, comments: [] },
  steps: cleanSteps(),
  carriedRead: ['CUL-2677', 'CUL-2672', 'CUL-2921', 'CUL-1083'],
  queue: [],
  teamCalls: [],
  teamCallsRead: { read: 0, of: 0 },
  ...over,
});

/** A report comment as a previous weekly pass left it. */
const record = (at: string, n: number, complete = true) => ({ createdAt: at, body: `## Weekly grooming pass\n\n**Pass record:** new findings ${n} · complete ${complete ? 'yes' : 'no'}\n\n— Product Owner lens, grooming pass ${at.slice(0, 10)}` });

/** Real queue items (list_issues, label Waiting on PM, 2026-12-06), their TL;DR as listed. */
const Q: Record<string, QueueItem> = {
  'CUL-2895': {
    id: 'CUL-2895',
    title: '📱 PM device script: every on-phone check in one run',
    description: '**TL;DR — plain English:** These are the checks that need your phone in your hand. Before this script they sat as separate items on your queue.',
    labels: ['Gate: device', 'Waiting on PM'],
    createdAt: '2026-11-22T05:49:10.772Z',
    lastHumanCommentAt: null,
  },
  'CUL-2156': {
    id: 'CUL-2156',
    title: '🏛️ Ratify the Principles proposal (now v2.5): edits E1 to E11 (E6 and E9 clinical)',
    description: "**TL;DR — plain English:** Eleven proposed additions to the design principles restate rules you already ruled in October. **Reply yes, no or change to each of E1 to E7 and E9 to E11; read E6 and E9 with Dr. Chen, because they're clinical.**",
    labels: ['Waiting on PM', 'Area: Docs', 'Gate: clinical'],
    createdAt: '2026-10-23T15:56:01.556Z',
    lastHumanCommentAt: null,
  },
  'CUL-2894': {
    id: 'CUL-2894',
    title: '🎛️ PM console list: every dashboard, legal and App Store Connect step in one place',
    description: '**TL;DR — plain English:** These are the jobs only you can do, because each one happens in a website console (GitHub, Supabase, Apple, Expo, RevenueCat) or with a lawyer.',
    labels: ['Waiting on PM'],
    createdAt: '2026-11-22T05:48:54.542Z',
    lastHumanCommentAt: null,
  },
  'CUL-1683': {
    id: 'CUL-1683',
    title: '🎁 Delight from the record: the brainstorm, round 1 (11 decisions)',
    description: '## TL;DR — plain English\n\nThe PM asked whether Culprit could hand owners lighthearted nuggets from their own data.',
    labels: ['Waiting on PM', 'Feature'],
    createdAt: '2026-10-08T23:03:11.160Z',
    lastHumanCommentAt: null,
  },
  'CUL-2936': {
    id: 'CUL-2936',
    title: "/dispatch: Correct the visit — what's holding the run order",
    description: 'TL;DR — plain English: Three rulings hold three rows.',
    labels: ['Waiting on PM'],
    createdAt: '2026-11-29T23:51:32.280Z',
    lastHumanCommentAt: null,
  },
  'CUL-507': {
    id: 'CUL-507',
    title: '🎞️ Video as evidence — record or import a short clip of a behaviour, on the record, for the vet (B-757 restored)',
    description: '**TL;DR — plain English:** Some of the things a vet most wants to see cannot be photographed.\n\n**Blocks:** —',
    labels: ['Legacy', 'Waiting on PM'],
    createdAt: '2026-08-15T21:50:47.543Z',
    lastHumanCommentAt: '2026-09-20T10:00:00Z',
  },
};
/** A deploy ask in the shape the board's pre-CUL-1147 deploy issues took ("PM deploys from the Codespace"). */
const DEPLOY: QueueItem = { ...Q['CUL-2894'], id: 'CUL-2863', title: 'Deploy ask', description: '**TL;DR — plain English:** One Codespace command redeploys the held function.', labels: ['Waiting on PM'] };
/** CUL-629's labels and title, with one invariant-shaped ask added to its TL;DR (no real queue item carries one today). */
const RULED: QueueItem = { ...Q['CUL-2894'], id: 'CUL-629', title: '🆕 Something new', description: '**TL;DR — plain English:** Should the new tag be a Premium perk? Pets > $ answers it.', labels: ['Waiting on PM', 'Area: UX polish'] };

/** Real team calls, as posted. */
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
/** The skill's own example shape (backlog-groomer step 12). */
const CALL_SKILL: TeamCallFact = {
  issue: 'CUL-888',
  at: '2026-12-10T09:00:00Z',
  body: '**Team call** (Designer). The empty state reads "Nothing logged yet today": inside nyx-voice, the copy pack\'s register. Not taken: "No logs yet". The PM can reverse this by replying here. — Designer lens, grooming pass 2026-10-09',
  labels: ['Area: Copy/Voice'],
  replies: [],
};

// ── The kill criterion ──────────────────────────────────────────────────────────────────────

describe('the kill criterion: median zero new findings over five consecutive complete passes', () => {
  const four = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06'].map((d) => record(`${d}T01:43:00Z`, 0));

  it('fires on the fifth quiet pass, and the report and last_pass name it', () => {
    const r = real.runWeekly(facts({ standing: { ...facts().standing, comments: four } }));
    expect(r.killed).toBe(true);
    expect(r.report).toContain(`**Disabled.** The criterion fired: ${real.KILL_CRITERION}`);
    const patch = r.writes.find((w) => 'patch' in w);
    expect(patch && 'patch' in patch && patch.patch[0].new_string).toBe(`**last_pass:** 2026-12-13 — disabled (kill criterion: ${real.KILL_CRITERION})`);
  });

  it('a disabled pass refuses to run again', () => {
    const r = real.runWeekly(facts({ standing: { ...facts().standing, comments: four } }));
    const p = r.writes.find((w) => 'patch' in w);
    const desc = p && 'patch' in p ? p.patch.reduce((d, x) => d.replace(x.old_string, x.new_string), CUL_1962_DESCRIPTION) : '';
    expect(() => real.runWeekly(facts({ standing: { ...facts().standing, description: desc } }))).toThrow(/the pass is disabled/);
  });

  it('does not fire before five passes, nor when the median is not zero', () => {
    expect(real.killVerdict(four.map((c) => ({ at: c.createdAt, newFindings: 0, complete: true }))).killed).toBe(false);
    const mixed = [1, 1, 0, 0, 2].map((n, i) => ({ at: `2026-11-0${i + 1}T00:00:00Z`, newFindings: n, complete: true }));
    expect(real.killVerdict(mixed)).toEqual({ killed: false, window: [1, 1, 0, 0, 2] });
    const twoOfFive = [0, 0, 3, 0, 1].map((n, i) => ({ at: `2026-11-0${i + 1}T00:00:00Z`, newFindings: n, complete: true }));
    expect(real.killVerdict(twoOfFive).killed).toBe(true);
  });

  it('a truncated pass does not count toward the kill', () => {
    const r = real.runWeekly(facts({ standing: { ...facts().standing, comments: [...four.slice(0, 3), record('2026-12-06T01:43:00Z', 0, false)] } }));
    expect(r.killed).toBe(false);
    expect(r.report).toContain('complete passes counted: 4 of 5');
  });

  it('reads only the last five complete passes', () => {
    const old = [record('2026-10-01T00:00:00Z', 9), ...four];
    expect(real.killVerdict(real.passHistory(old)).window).toEqual([9, 0, 0, 0, 0]);
    expect(real.runWeekly(facts({ standing: { ...facts().standing, comments: old } })).killed).toBe(true);
  });

  it.each([
    ['the median test', ['median(window) === 0', 'median(window) < 2']],
    ['the five-pass floor', ['window.length === KILL_WINDOW && ', '']],
    ['complete passes only', ['.filter((p) => p.complete).slice(-KILL_WINDOW)', '.slice(-KILL_WINDOW)']],
    ['the trailing window', ['.slice(-KILL_WINDOW).map', '.slice(0, KILL_WINDOW).map']],
    ['the disabled refusal', ["if (isDisabled(mem)) throw new Error(`the pass is disabled: ${mem.lastPass}`);", '']],
  ] as [string, [string, string]][])('mutant: %s', (_, pair) => {
    const checks = (m: Mod) => {
    const four5 = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06'].map((d) => record(`${d}T01:43:00Z`, 0));
    return [
      () => m.killVerdict([1, 1, 0, 0, 2].map((n, i) => ({ at: `2026-11-0${i + 1}T00:00:00Z`, newFindings: n, complete: true }))).killed === false,
      () => m.killVerdict(four5.map((c) => ({ at: c.createdAt, newFindings: 0, complete: true }))).killed === false,
      () => m.runWeekly(facts({ standing: { ...facts().standing, comments: [...four5.slice(0, 3), record('2026-12-06T01:43:00Z', 0, false)] } })).killed === false,
      () => m.killVerdict(m.passHistory([0, 0, 0, 3, 3, 3, 3, 3].map((n, i) => record(`2026-10-0${i + 1}T00:00:00Z`, n)))).killed === false,
      () => {
        try {
          m.runWeekly(facts({ standing: { ...facts().standing, description: CUL_1962_DESCRIPTION.replace('**last_pass:** 2026-12-04 (attended pass; 72 proposals cancel on 2026-12-11)', '**last_pass:** 2026-12-06 — disabled (kill criterion: x)') } }));
          return false;
        } catch {
          return true;
        }
      },
    ];
    };
    expect(checks(real).every((ok) => ok())).toBe(true);
    expect(checks(mutant(pair)).every((ok) => ok())).toBe(false);
  });
});

// ── The standing issue: one, open, comments only ────────────────────────────────────────────

describe('one standing issue, rewritten in place, comments only', () => {
  it('every write is on CUL-1962, and only linear.sh comment or linear.sh issue update', () => {
    const r = real.runWeekly(facts());
    expect(r.writes.length).toBeGreaterThanOrEqual(3);
    for (const w of r.writes) {
      expect(['linear.sh comment', 'linear.sh issue update']).toContain(w.tool);
      expect('id' in w ? w.id : w.issueId).toBe('CUL-1962');
    }
    expect(SRC).not.toMatch(/tool: 'create_attachment'/);
  });

  it('refuses any other standing issue (CUL-719 was the dated one)', () => {
    expect(() => real.runWeekly(facts({ standing: { ...facts().standing, id: 'CUL-719' } }))).toThrow(/standing issue is CUL-1962/);
  });

  it('reopens a completed standing issue first (CUL-719 sat Done with five calls unruled)', () => {
    const r = real.runWeekly(facts({ standing: { ...facts().standing, stateType: 'completed' } }));
    expect(r.writes[0]).toEqual({ tool: 'linear.sh issue update', id: 'CUL-1962', state: 'Todo' });
    expect(r.report).toContain('was `completed`, reopened to Todo');
    expect(real.mustReopen('canceled')).toBe(true);
    expect(real.mustReopen('unstarted')).toBe(false);
  });

  it('rewrites exactly the two memory lines, and writes memory last', () => {
    const r = real.runWeekly(facts({ steps: cleanSteps().map((s) => (s.step === '6' ? { ...s, findings: [{ id: 'CUL-2921', line: 'no project' }, { id: 'CUL-3001', line: 'stripped Waiting on PM', applied: true }] } : s)) }));
    const last = r.writes[r.writes.length - 1];
    expect('patch' in last).toBe(true);
    if (!('patch' in last)) return;
    expect(last.patch.map((p) => p.old_string)).toEqual([
      '**last_pass:** 2026-12-04 (attended pass; 72 proposals cancel on 2026-12-11)',
      CUL_1962_DESCRIPTION.split('\n').find((l) => l.startsWith('**carry_forward:**')),
    ]);
    // The attended pass's prose has no id to re-read, so it rides along verbatim after the marker.
    expect(last.patch[1].new_string).toBe(`**carry_forward:** CUL-2921 (1; the lines are in the 2026-12-13 report) · for a human, not by id: ${real.parseMemory(CUL_1962_DESCRIPTION).carryForward}`);
    expect(r.newFindings).toBe(1); // CUL-3001 is new; CUL-2921 was carried
  });

  it('refuses a description whose memory is missing or doubled', () => {
    expect(() => real.parseMemory('**Blocks:** —')).toThrow(/last_pass/);
    expect(() => real.parseMemory(`${CUL_1962_DESCRIPTION}\n**carry_forward:** x`)).toThrow(/carry_forward:\*\* exactly once \(found 2\)/);
  });

  it.each([
    ['reopen: completed', ["new Set(['completed', 'canceled', 'duplicate'])", "new Set(['canceled', 'duplicate'])"]],
    ['memory exactly once', ['if (hits.length !== 1)', 'if (hits.length < 1)']],
    ['carry excludes applied', ['all.filter((x) => !x.applied)', 'all']],
    ['new excludes carried', ['found.filter((id) => !carried.includes(id))', 'found']],
    ['no attachment', ["writes.push({ tool: 'linear.sh comment', issueId: STANDING_ISSUE, body: digest });", "writes.push({ tool: 'create_attachment', issueId: STANDING_ISSUE, body: digest } as never);"]],
    ['the standing id', ['if (f.standing.id !== STANDING_ISSUE) throw', 'if (false) throw']],
  ] as [string, [string, string]][])('mutant: %s', (_, pair) => {
    const m = mutant(pair);
    const ok = (mm: Mod) => {
      try {
        if (!mm.mustReopen('completed')) return false;
        if (!/found 2/.test(String((() => { try { mm.parseMemory(`${CUL_1962_DESCRIPTION}\n**carry_forward:** x`); } catch (e) { return e; } return ''; })()))) return false;
        const r = mm.runWeekly(facts({ steps: cleanSteps().map((s) => (s.step === '6' ? { ...s, findings: [{ id: 'CUL-2921', line: 'no project' }, { id: 'CUL-3001', line: 'stripped', applied: true }] } : s)) }));
        if (r.newFindings !== 1) return false;
        const last = r.writes[r.writes.length - 1];
        if (!('patch' in last) || !last.patch[1].new_string.startsWith('**carry_forward:** CUL-2921 (1;')) return false;
        if (!r.writes.every((w) => w.tool === 'linear.sh comment' || w.tool === 'linear.sh issue update')) return false;
        try {
          mm.runWeekly(facts({ standing: { ...facts().standing, id: 'CUL-719' } }));
          return false;
        } catch {
          return true;
        }
      } catch {
        return false;
      }
    };
    expect(ok(real)).toBe(true);
    expect(ok(m)).toBe(false);
  });
});

// ── Coverage and step order ─────────────────────────────────────────────────────────────────

describe('a per-step coverage line, and the steps in order of measured yield', () => {
  it('prints read of candidates for every step, and "not run" for a missing one', () => {
    const steps = cleanSteps().filter((s) => s.step !== '13').map((s) => (s.step === '6' ? { ...s, candidates: 90, read: 40 } : s));
    const r = real.runWeekly(facts({ steps }));
    expect(r.report).toContain('- step 6: 40 of 90 candidates read');
    expect(r.report).toContain('- step 13: not run');
    expect(r.complete).toBe(false);
    expect(r.report).toContain('**Pass record:** new findings 0 · complete no');
  });

  it('a carry_forward id not re-read makes the pass incomplete (the 2026-09-06 twelve)', () => {
    const r = real.runWeekly(facts({ carriedRead: ['CUL-2677'] }));
    expect(r.complete).toBe(false);
    expect(r.report).toContain('- carry_forward: 1 of 4 re-read');
    expect(real.runWeekly(facts()).complete).toBe(true);
  });

  it('leads with the checks that fire, and runs the merged-PR reconciliation last', () => {
    expect(real.STEP_ORDER.slice(0, 4).map((s) => s.step)).toEqual(['6', '4', '3', '7']);
    expect(real.STEP_ORDER[real.STEP_ORDER.length - 1].step).toBe('1');
    const r = real.runWeekly(facts());
    expect(r.report.indexOf('- step 6:')).toBeLessThan(r.report.indexOf('- step 1:'));
  });

  it('refuses a step that is not a finding step (12 and 15 are rendered, not detected)', () => {
    expect(() => real.runWeekly(facts({ steps: [...cleanSteps(), { step: '12', candidates: 1, read: 1, findings: [] }] }))).toThrow(/not a finding step/);
  });

  it.each([
    ['every candidate read', ['return s !== undefined && s.read >= s.candidates;', 'return s !== undefined;']],
    ['every step ran', ['return s !== undefined && s.read >= s.candidates;', 'return s === undefined || s.read >= s.candidates;']],
    ['carried ids re-read', ['return allRead && carried.every((id) => carriedRead.includes(id));', 'return allRead;']],
    ['step 1 last', ["{ step: '6', name: 'label and state hygiene' },", "{ step: '1', name: 'x' },"], ["  { step: '1', name: 'merged-PR status reconciliation' },", "  { step: '6', name: 'y' },"]],
  ] as [string, ...[string, string][]][])('mutant: %s', (_, ...pairs) => {
    const m = mutant(...pairs);
    const ok = (mm: Mod) =>
      mm.runWeekly(facts({ steps: cleanSteps().map((s) => (s.step === '6' ? { ...s, candidates: 90, read: 40 } : s)) })).complete === false &&
      mm.runWeekly(facts({ steps: cleanSteps().filter((s) => s.step !== '13') })).complete === false &&
      mm.runWeekly(facts({ carriedRead: [] })).complete === false &&
      mm.STEP_ORDER[mm.STEP_ORDER.length - 1].step === '1';
    expect(ok(real)).toBe(true);
    expect(ok(m)).toBe(false);
  });
});

// ── The queue, as sittings ──────────────────────────────────────────────────────────────────

describe('the queue rendered as sittings, plus already ruled', () => {
  const queue = [Q['CUL-2895'], Q['CUL-2156'], Q['CUL-2894'], Q['CUL-1683'], Q['CUL-2936'], DEPLOY, RULED];

  it('groups by instrument from the TL;DR first line, member ids underneath', () => {
    const s = real.renderSittings(queue);
    expect(s).toContain('- **On the phone — 1 check, one session**: CUL-2895');
    expect(s).toContain('- **With Dr. Chen — 1 ruling, CUL-583 books it**: CUL-2156');
    expect(s).toContain('- **One Codespace command — 1 deploy**: CUL-2863');
    expect(s).toContain('- **At a console — 1 task**: CUL-2894');
    expect(s).toContain('- **At the docket — 1 ruling, two 30-minute sittings a week**: CUL-1683');
    expect(s).toContain('- /dispatch indexes (not questions): CUL-2936');
    expect(s).toContain('- **Already ruled — candidates to close** (1): CUL-629 (Pets > $)');
  });

  it('reads a TL;DR heading with no colon (CUL-1683) by its first line, not the heading', () => {
    expect(real.tldrFirstLine(Q['CUL-1683'].description)).toBe('The PM asked whether Culprit could hand owners lighthearted nuggets from their own data.');
  });

  it('never calls a clinical or privacy item already ruled', () => {
    expect(real.alreadyRuled({ ...RULED, labels: ['Gate: clinical'] })).toBeNull();
    expect(real.alreadyRuled({ ...RULED, description: `${RULED.description} The vet report reads it.` })).toBeNull();
  });

  it.each([
    ['phone', ["{ k: 'phone', re:", "{ k: 'docket', re:"]],
    ['Dr. Chen', ["{ k: 'chen', re:", "{ k: 'docket', re:"]],
    ['codespace', ["{ k: 'codespace', re:", "{ k: 'docket', re:"]],
    ['console', ["{ k: 'console', re:", "{ k: 'docket', re:"]],
    ['TL;DR heading without colon', ['(?::\\**|\\n)', ':\\**']],
    ['the clinical exclusion', ['if (CLINICAL_WORDS.test(text)) return null;', '']],
    ['the label exclusion', ['if (item.labels.some((l) => KEPT_LABELS.test(', 'if (item.labels.some((l) => !KEPT_LABELS.test(']],
    ['an index is not a question', ['if (isDispatchIndex(q)) continue;', '']],
    ['Pets > $ is already ruled', ["{ name: 'Pets > $', re:", "{ name: 'Pets > $', re: /^$/, x:"]],
  ] as [string, [string, string]][])('mutant: %s', (_, pair) => {
    const m = mutant(pair);
    const ok = (mm: Mod) => {
      const s = mm.renderSittings(queue).join('\n');
      return (
        s.includes('On the phone — 1 check, one session**: CUL-2895') &&
        s.includes('With Dr. Chen — 1 ruling, CUL-583 books it**: CUL-2156') &&
        s.includes('One Codespace command — 1 deploy**: CUL-2863') &&
        s.includes('At a console — 1 task**: CUL-2894') &&
        s.includes('At the docket — 1 ruling, two 30-minute sittings a week**: CUL-1683') &&
        !/Dr\. Chen[^\n]*CUL-2936|docket[^\n]*CUL-2936/.test(s) &&
        s.includes('candidates to close** (1): CUL-629 (Pets > $)') &&
        mm.alreadyRuled({ ...RULED, labels: ['Gate: clinical'] }) === null &&
        mm.alreadyRuled({ ...RULED, description: `${RULED.description} The vet report reads it.` }) === null &&
        mm.tldrFirstLine(Q['CUL-1683'].description).startsWith('The PM asked')
      );
    };
    expect(ok(real)).toBe(true);
    expect(ok(m)).toBe(false);
  });
});

// ── 60 days untouched: report, never write ──────────────────────────────────────────────────

describe('an item untouched for 60 days is reported with what happens if never done, and never written', () => {
  it('reports CUL-507 (last comment 2026-09-20) and not a fresh one', () => {
    const lines = real.untouched([Q['CUL-507'], Q['CUL-2895']], NOW);
    expect(lines).toEqual(['- CUL-507 untouched since 2026-09-20 (83 days). If never done: its Blocks: line says nothing waits on it.']);
  });

  it('names what it holds back when its Blocks: line names something', () => {
    expect(real.ifNeverDone('x\n**Blocks:** the 1.2.0 cut.')).toBe('it holds back the 1.2.0 cut');
    expect(real.ifNeverDone('no line')).toBe('it names no Blocks: line, so nothing is recorded as waiting on it');
  });

  it('writes nothing for it: every write is on the standing issue', () => {
    const r = real.runWeekly(facts({ queue: [Q['CUL-507']] }));
    expect(r.report).toContain('- CUL-507 untouched since 2026-09-20');
    expect(r.writes.every((w) => ('id' in w ? w.id : w.issueId) === 'CUL-1962')).toBe(true);
  });

  it.each([
    ['the 60-day line', ['.filter((x) => x.days >= UNTOUCHED_DAYS)', '.filter((x) => x.days >= 1000)']],
    ['the newest comment counts', ['human ? Date.parse(human) || 0 : 0', '0']],
    ['a dash means nothing waits', ["if (/^(?:—|-|–|nothing|none|n\\/a)/i.test(text)) return 'its Blocks: line says nothing waits on it';", '']],
  ] as [string, [string, string]][])('mutant: %s', (_, pair) => {
    const m = mutant(pair);
    const ok = (mm: Mod) =>
      JSON.stringify(mm.untouched([Q['CUL-507'], { ...Q['CUL-2895'], createdAt: '2026-11-01T00:00:00Z', lastHumanCommentAt: '2026-12-01T00:00:00Z' }], NOW)) ===
      JSON.stringify(['- CUL-507 untouched since 2026-09-20 (83 days). If never done: its Blocks: line says nothing waits on it.']);
    expect(ok(real)).toBe(true);
    expect(ok(m)).toBe(false);
  });
});

// ── The weekly digest of team calls ─────────────────────────────────────────────────────────

describe('the weekly team-call digest: by class, option not taken, reversals per class', () => {
  const week = { now: NOW, teamCallsRead: { read: 3, of: 3 } };

  it('parses both shapes on the board', () => {
    expect(real.parseTeamCall(CALL_926.body)).toMatchObject({ lens: 'Dir. of Engineering', notTaken: 'reconstructing the old ledger from git history, which would test a file nothing writes any more' });
    expect(real.parseTeamCall(CALL_SKILL.body)).toMatchObject({ lens: 'Designer', notTaken: '"No logs yet"' });
  });

  it('lists this week by class, with the option not taken and the coverage', () => {
    const d = real.renderDigest({ ...week, teamCalls: [CALL_926, CALL_SKILL] });
    expect(d).toContain('— 2 logged, 0 reversed.');
    expect(d).toContain('coverage: 3 of 3 issues read for team calls');
    expect(d).toMatch(/\*\*engineering\*\* \(1\)\n- CUL-926 \(Dir\. of Engineering\): Clause 6 reads/);
    expect(d).toMatch(/\*\*copy\*\* \(1\)\n- CUL-888 \(Designer\): .* · not taken: "No logs yet"/);
  });

  it('a PM reply reverses; an agent-signed reply does not', () => {
    const agent = { ...CALL_926, replies: [{ createdAt: '2026-12-06T20:00:00Z', body: 'Carried.\n\n— /dispatch, session x' }] };
    const pm = { ...CALL_926, replies: [{ createdAt: '2026-12-07T09:00:00Z', body: 'No, rebuild the ledger.' }] };
    expect(real.isReversed(agent)).toBe(false);
    expect(real.isReversed(pm)).toBe(true);
  });

  it('counts reversals per class over four weeks, and sends a class over 10% back to kept', () => {
    // CUL-2994's real call plus nine engineering calls in its shape over the four weeks; the PM reverses two.
    const calls = Array.from({ length: 10 }, (_, i) => ({ ...CALL_2994, issue: `CUL-${3100 + i}`, at: `2026-11-${String(16 + i).padStart(2, '0')}T12:00:00Z`, replies: i < 2 ? [{ createdAt: '2026-11-30T00:00:00Z', body: 'Reverse this.' }] : [] }));
    const d = real.renderDigest({ ...week, teamCalls: [...calls, CALL_SKILL] });
    expect(d).toContain('**Reversals, last four weeks:** engineering 2 of 10 · copy 0 of 1');
    expect(d).toContain('engineering calls return to kept: the PM reversed 2 of 10 (20%)');
    expect(d).toContain('It goes back to the kept list');
    const one = calls.map((c, i) => (i === 1 ? { ...c, replies: [] } : c));
    expect(real.renderDigest({ ...week, teamCalls: one })).not.toContain('return to kept');
  });

  it('says so when no call was logged', () => {
    expect(real.renderDigest({ ...week, teamCalls: [] })).toContain('No team calls logged this week.');
  });

  it.each([
    ['agent replies do not reverse', ['!signedByAgent(r.body)', 'true']],
    ['the session shape is parsed', ["|[—–-]\\s*([^\\n]+?)\\s+lens\\b[^.:\\n]*)?", ")?"]],
    ['"Option not taken" is read', ['const nt = rest.match(/(?:Option )?not taken:', 'const nt = rest.match(/(?:Option )?not  taken:']],
    ['the week window', ['const week = calls.filter((c) => Date.parse(c.at) > t - DIGEST_DAYS * DAY);', 'const week = calls;']],
    ['back to kept is said', ['for (const b of classesBackToKept(asCalls, f.now)) lines.push(', 'for (const b of [] as ReturnType<typeof classesBackToKept>) lines.push(']],
    ['grouped by class', ['const mine = week.filter((c) => cls(c) === k);', "const mine = k === 'engineering' ? week : [];"]],
  ] as [string, [string, string]][])('mutant: %s', (_, pair) => {
    const m = mutant(pair);
    const ok = (mm: Mod) => {
      const calls = Array.from({ length: 10 }, (_, i) => ({ ...CALL_2994, issue: `CUL-${3100 + i}`, at: `2026-11-${String(16 + i).padStart(2, '0')}T12:00:00Z`, replies: i < 2 ? [{ createdAt: '2026-11-30T00:00:00Z', body: 'Reverse this.' }] : [] }));
      const old = { ...CALL_2994, issue: 'CUL-3200', at: '2026-12-01T00:00:00Z' };
      const d = mm.renderDigest({ ...week, teamCalls: [...calls, old, { ...CALL_926, replies: [{ createdAt: '2026-12-06T20:00:00Z', body: 'Carried.\n\n— /dispatch, session x' }] }, CALL_SKILL] });
      return (
        d.includes('— 2 logged, 0 reversed.') &&
        d.includes('- CUL-926 (Dir. of Engineering): Clause 6 reads') &&
        d.includes('not taken: reconstructing the old ledger from git history') &&
        d.includes('**copy** (1)') &&
        d.includes('engineering calls return to kept')
      );
    };
    expect(ok(real)).toBe(true);
    expect(ok(m)).toBe(false);
  });
});

// ── The code review's counterexamples (PR-21 relaunch, 2026-12-06) ──────────────────────────
// Each case reds on the source before its fix; each fix has a mutant that undoes it.

describe('memory and history hold under a skipped id, a wrapped field, a retried pass', () => {
  const unreadCarry = (m: Mod) => {
    const r = m.runWeekly(facts({ carriedRead: ['CUL-2677', 'CUL-2672', 'CUL-1083'] }));
    const last = r.writes[r.writes.length - 1];
    return r.complete === false && 'patch' in last && last.patch[1].new_string.split(' · for a human')[0].includes('CUL-2921');
  };
  const wrapped = (m: Mod) => {
    try {
      m.parseMemory(CUL_1962_DESCRIPTION.replace('was never applied.', 'was never applied.\n  CUL-2999, CUL-3000'));
      return false;
    } catch (e) {
      return /must be one line/.test(String(e));
    }
  };
  // Four real passes, the third retried a minute later; the current pass is the fifth quiet one only if the retry counts.
  const retried = ['2026-11-22', '2026-11-29', '2026-12-06'].map((d) => record(`${d}T01:43:00Z`, 0));
  const retry = (m: Mod) => m.runWeekly(facts({ standing: { ...facts().standing, comments: [...retried, record('2026-12-06T01:44:00Z', 0)] } })).killed === false;
  // Linear can hand comments newest first: the window must still be the latest five.
  const newestFirst = (m: Mod) => {
    const recs = [3, 0, 0, 0, 0, 0].map((n, i) => record(`2026-11-0${i + 1}T00:00:00Z`, n)).reverse();
    return m.killVerdict(m.passHistory(recs)).window.join(',') === '0,0,0,0,0';
  };
  const humanQuote = (m: Mod) => m.passHistory([{ createdAt: '2026-11-01T00:00:00Z', body: 'Quoting it: **Pass record:** new findings 0 · complete yes' }]).length === 0;
  const pmDash = (m: Mod) => m.isReversed({ at: '2026-12-06T00:00:00Z', replies: [{ createdAt: '2026-12-07T00:00:00Z', body: 'No.\n— and rebuild the ledger instead.\nPlease redo it.' }] });
  const dupStep = (m: Mod) => {
    try {
      m.runWeekly(facts({ steps: [...cleanSteps(), { step: '6', candidates: 1, read: 1, findings: [] }] }));
      return false;
    } catch (e) {
      return /reported twice/.test(String(e));
    }
  };

  it('an unread carried id stays in carry_forward, and the pass reads incomplete', () => expect(unreadCarry(real)).toBe(true));
  it('a memory field wrapped onto a second line is refused', () => expect(wrapped(real)).toBe(true));
  it('a retried pass counts once toward the kill', () => expect(retry(real)).toBe(true));
  it('history reads oldest first whatever order the comments arrive in', () => expect(newestFirst(real)).toBe(true));
  it("only the pass's own report counts as a pass record", () => expect(humanQuote(real)).toBe(true));
  it('a PM reply with an em dash mid-text still reverses', () => expect(pmDash(real)).toBe(true));
  it('a step reported twice is refused', () => expect(dupStep(real)).toBe(true));
  // A retry whose first run posted its report (headed with today's date, just before midnight) and failed on the patch.
  const sameDay = (m: Mod) => {
    const firstRun = { createdAt: '2026-12-12T23:59:00Z', body: '## Weekly grooming pass — 2026-12-13\n\n**Pass record:** new findings 0 · complete yes' };
    return m.runWeekly(facts({ standing: { ...facts().standing, comments: [...retried, firstRun] } })).killed === false;
  };
  it("a retry replaces its own first run's record, across midnight too", () => expect(sameDay(real)).toBe(true));
  // Both shapes from the board: CUL-1083's 10-11 comment (`*— Product Owner lens…*`) and CUL-1654's 10-23 one (signed mid-line).
  const signedShapes = (m: Mod) =>
    !m.isReversed({ at: '2026-12-06T00:00:00Z', replies: [{ createdAt: '2026-12-07T00:00:00Z', body: 'Applied.\n\n*— Product Owner lens, grooming pass 2026-10-11*' }] }) &&
    !m.isReversed({ at: '2026-12-06T00:00:00Z', replies: [{ createdAt: '2026-12-07T00:00:00Z', body: 'Left for the next step. — Product Owner lens, grooming pass 2026-10-23' }] }) &&
    m.isReversed({ at: '2026-12-06T00:00:00Z', replies: [{ createdAt: '2026-12-07T00:00:00Z', body: 'No — do the other one.' }] });
  it('an agent signature in italics or mid-line is still an agent', () => expect(signedShapes(real)).toBe(true));
  // The dry run of 2026-12-06 against the live board: what its output showed wrong.
  const proseOnce = (m: Mod) => {
    const r1 = m.runWeekly(facts());
    const p1 = r1.writes[r1.writes.length - 1];
    if (!('patch' in p1)) return false;
    const d2 = p1.patch.reduce((d, x) => d.replace(x.old_string, x.new_string), CUL_1962_DESCRIPTION);
    const r2 = m.runWeekly(facts({ now: '2026-12-20T01:43:00Z', standing: { ...facts().standing, description: d2 } }));
    const p2 = r2.writes[r2.writes.length - 1];
    if (!('patch' in p2)) return false;
    const prose = m.parseMemory(CUL_1962_DESCRIPTION).carryForward;
    return p2.patch[1].new_string.endsWith(prose) && p2.patch[1].new_string.split(prose).length === 2 && m.carriedProse('CUL-1 (1; the lines are in the 2026-12-06 report)') === '';
  };
  const vetIsNotChen = (m: Mod) => m.instrumentOf({ description: '**TL;DR — plain English:** Some of the things a vet most wants to see cannot be photographed.' }) === 'docket';
  const sessionLens = (m: Mod) =>
    m.parseTeamCall('**Team call** — Dir. of Engineering lens, session PR-44. The instruction budget had 274 B of room. Option not taken: trimming prose.').call.startsWith('The instruction budget');
  // CUL-1654 as the dry run read it: created 2026-10-07, its only later comment a pass's, signed mid-line.
  const passCommentIsNotATouch = (m: Mod) =>
    m.untouched(
      [{ ...Q['CUL-2894'], id: 'CUL-1654', createdAt: '2026-10-07T16:51:22.998Z', lastHumanCommentAt: '2026-11-30T00:00:00Z', comments: [{ createdAt: '2026-10-23T17:58:56.870Z', body: 'Left for the next step. — Product Owner lens, grooming pass 2026-10-23' }, { createdAt: '2026-10-20T00:00:00Z', body: '**Claimed** — branch `claude/x`.' }] }],
      NOW,
    ).length === 1 && m.lastHumanAt([{ createdAt: '2026-11-01T00:00:00Z', body: 'Yes, do it.' }]) === '2026-11-01T00:00:00.000Z';
  it("a pass's own comment does not count as touching a queue item", () => expect(passCommentIsNotATouch(real)).toBe(true));
  it("an attended pass's prose survives the rewrite, once, never doubled", () => expect(proseOnce(real)).toBe(true));
  it('a bare "vet" is not the Dr. Chen sitting (CUL-507)', () => expect(vetIsNotChen(real)).toBe(true));
  it('a lens signed "…lens, session PR-44." keeps the session out of the call (CUL-2903)', () => expect(sessionLens(real)).toBe(true));

  it.each([
    ['unread ids carried', ['...all.filter((x) => !x.applied).map((x) => x.id), ...unread]', '...all.filter((x) => !x.applied).map((x) => x.id)]'], unreadCarry],
    ['one-line fields', ["if (next !== undefined && next.trim() !== '') throw", 'if (false) throw'], wrapped],
    ['one record per date', ['for (const { date, rec } of recs) byDate.set(date, rec);', 'for (const { date, rec } of recs) byDate.set(rec.at, rec);'], retry],
    ['the history sort', ['.sort((a, b) => Date.parse(a.rec.at) - Date.parse(b.rec.at));', ';'], newestFirst],
    ['the report heading', ['x.m !== null && x.h !== null', 'x.m !== null'], humanQuote],
    ['the last line signs', ["const last = (body.trimEnd().split('\\n').pop() ?? '')", "const last = (body.trimEnd().split('\\n').find((l) => /^\\s*—/.test(l)) ?? '')"], pmDash],
    ['the pass reads the comments itself', ['const human = q.comments ? lastHumanAt(q.comments) : q.lastHumanCommentAt;', 'const human = q.lastHumanCommentAt;'], passCommentIsNotATouch],
    ['agent comments are not a touch', ['comments.filter((c) => !signedByAgent(c.body) && ', 'comments.filter((c) => '], passCommentIsNotATouch],
    ['prose rides along', ['const carry = prose ? `${ids}${PROSE_MARK}${prose}` : ids;', 'const carry = ids;'], proseOnce],
    ['prose is not re-copied', ['if (PASS_CARRY.test(t)) return i >= 0', 'if (false) return i >= 0'], proseOnce],
    ['no bare vet', ['re: /\\bDr\\.? Chen\\b|\\bclinical\\b/i', 're: /\\bDr\\.? Chen\\b|\\bclinical\\b|\\bvet\\b/i'], vetIsNotChen],
    ['the session after the lens', ['\\s+lens\\b[^.:\\n]*)?', '\\s+lens\\b)?'], sessionLens],
    ['italic and inline signatures', ['return AGENT_SIGNED.test(last) || SIGNED_INLINE.test(last);', 'return AGENT_SIGNED.test(last);'], signedShapes],
    ['the current pass replaces its date', ['.filter((p) => p.date !== date)', ''], sameDay],
    ['duplicate steps', ["if (new Set(f.steps.map((s) => s.step)).size !== f.steps.length) throw", 'if (false) throw'], dupStep],
  ] as [string, [string, string], (m: Mod) => boolean][])('mutant: %s', (_, pair, check) => {
    expect(check(real)).toBe(true);
    // Built outside the try: a stale anchor must fail the test, never pass as a killed mutant.
    const m = mutant(pair);
    let ok: boolean;
    try {
      ok = check(m);
    } catch {
      ok = false;
    }
    expect(ok).toBe(false);
  });
});
