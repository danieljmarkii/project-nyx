// The self merge deny list (CUL-2874). The shell half (merge-check.sh printing the verdict)
// is driven against fixture repositories in guards/mergeCheck.test.ts § self merge.
// Mutation proof: scripts/steward/selfMerge-mutants.ts.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { namedReviews } from './planRead.ts';
import { alongTheWay, guardLines, lookLines, DEPLOY_SELF_MERGE_RECONFIRMED, fileHold, reviewLines, FUNCTIONS, OPEN_FUNCTIONS, OPEN_PRODUCT, PUBLIC_BUILD_SHIPPED, RELEASE, selfMerge, type SelfMergeInput } from './selfMerge.ts';

const OPEN_RELEASE = { shipped: false, reconfirmed: null };
const SHIPPED = { shipped: true, reconfirmed: null };
const RECONFIRMED = { shipped: true, reconfirmed: { on: '2027-01-10', issue: 'CUL-2883' } };

const input = (over: Partial<SelfMergeInput> = {}): SelfMergeInput => ({ files: ['docs/git-first-aid.md'], deploys: [], changedLines: [], labels: [], applied: null, release: OPEN_RELEASE, ...over });

describe('a clinical path never qualifies', () => {
  it.each([
    ['lib/signalCopy.ts'],
    ['lib/incidentTierWords.ts'],
    ['lib/dietTrial.ts'],
    ['constants/lookWords.ts'],
    ['constants/eventTypes.ts'],
    ['supabase/functions/generate-signal/detection.ts'],
    ['supabase/functions/analyze-vomit/index.ts'],
    ['supabase/functions/generate-report/render.ts'],
    ['supabase/functions/_shared/incidentMayWait.ts'],
    ['supabase/functions/_shared/http.ts'],
    ['.claude/skills/clinical-guardrails/SKILL.md'],
    ['.claude/agents/adversarial-reviewer.md'],
    ['components/home/SignalZone.tsx'],
    ['app/event/[id].tsx'],
    ['guards/symptomLists.test.ts'],
  ])('%s is held', (f) => {
    const r = selfMerge(input({ files: [f] }));
    expect(r.verdict).toBe('held');
    expect([...r.lifted, ...r.reasons][0]).toMatch(new RegExp(`^${f.replace(/[[\].]/g, '\\$&')}: `));
  });

  it('a clinical file held alongside open ones still holds the whole PR', () => {
    expect(selfMerge(input({ files: ['docs/git-first-aid.md', 'docs/sessions/x.md', 'lib/signalCopy.ts'] })).verdict).toBe('held');
  });

  // The first adversarial pass (2026-11-25): six ways a clinical change opened. Each holds now.
  it.each([
    ['app/(tabs)/index.tsx', 'a Home withhold rule with no clinical word in its name'],
    ['app/insights/index.tsx', 'a screen kept.ts calls taste'],
    ['components/home/HomeHeader.tsx', 'a component kept.ts calls taste'],
    ['components/dashboard/Tile.tsx', 'a component no stem names'],
    ['lib/utils.ts', 'the day counters the detection engine imports'],
    ['app/(tabs)/index.intakeDecline.test.tsx', 'the test of a clinical rule, read by its whole name'],
    ['guards/worthRaising.test.ts', 'a guard no stem names'],
    ['jest.setup.js', 'a global setup that can mock a suite away'],
    ['__mocks__/expo-network.ts', 'a mock'],
    ['CLAUDE.md', 'the safety invariants and the merge rule'],
    ['.claude/rules/counts-and-claims.md', 'a rules file'],
    ['.claude/agents/code-reviewer.md', 'a reviewer'],
    ['docs/nyx-ai-signal-requirements.md', 'a clinical spec'],
    ['docs/research/feline-intake.md', 'a research brief'],
    // The second pass (2026-11-26): kept.ts's UI mechanics sit on write, sync and deletion paths.
    ['hooks/useSubmitGuard.ts', 'the symptom and intake write path'],
    ['lib/network.ts', 'sync and the deletion flow'],
    ['store/snackbarStore.ts', 'every failed save'],
    ['lib/fonts.ts', 'a mechanic, held until the PM opens it'],
    ['patches/@supabase+storage-js+2.0.0.patch', 'a patch to the Storage client'],
    ['scripts/sweep/prompt.ts', "the sweep child's merge rule"],
    ['scripts/dispatch/plan.ts', 'the plan gate'],
    ['.claude/commands/kickoff.md', 'a start gate'],
    ['.maestro/golden-meal.yaml', 'an end to end flow'],
    ['docs/vet-report-v3-discovery/fixtures/nyx-live.snapshot.json', 'a fixture a vet report test imports'],
  ])('%s holds (%s)', (f) => {
    expect(fileHold(f)).not.toBeNull();
  });

  // CUL-3002: the docs a reviewer or rule file names as the standard, and every skill. Each
  // opened before; each holds by rule 5 now, not by a name stem that a rename would lose.
  it.each([
    ['docs/personas.md', "the reviewers' lenses"],
    ['docs/engineering-lessons.md', "each rule's story (held by rule 5, not only a stem)"],
    ['docs/nyx-design-principles-v1_0.md', 'Principle 3: safety insights always lead'],
    ['docs/nyx-design-principles-v2_0.md', 'the next version of the principles'],
    ['docs/clinical-ruling-sheet-2026-10.md', 'the clinical ruling sheet'],
    ['docs/clinical-voice-inventory-2026-11.md', 'the clinical voice inventory'],
    ['docs/clinical-ruling-sheet-2027-01.md', 'the next dated ruling sheet'],
    ['docs/nyx-chart-standard.md', "the vet report's charts"],
    ['docs/nyx-filter-ux-requirements.md', 'what a lens may hide'],
    ['docs/nyx-history-v2-requirements.md', 'a spec pm-feature-review judges against'],
    ['docs/nyx-postprandial-receipt-requirements.md', 'a spec with clinical text and no clinical stem'],
    ['docs/clinical-ruling-sheet-part1.html', "a ruling page's source"],
    ['.claude/skills/learning/SKILL.md', 'a skill'],
    ['.claude/skills/some-new-skill/SKILL.md', 'a skill added later'],
  ])('%s holds by rule 5 (%s)', (f) => {
    expect(fileHold(f)).toBe('a rule, reviewer or skill that clinical or privacy work is held to');
    expect(selfMerge(input({ files: [f] })).verdict).toBe('held');
  });

  // A22 (CUL-3005): every doc CLAUDE.md's Read These table sends a session to before coding.
  it.each([
    ['docs/nyx-technical-spec-v1_0.md', 'a nyx spec (the hard constraints)'],
    ['docs/nyx-technical-spec-v2_0.md', 'the next version of the spec'],
    ['docs/food-library-redesign-requirements.md', 'a requirements spec without the nyx prefix'],
    ['docs/human-food-format-requirements.md', 'a requirements spec without the nyx prefix'],
    ['docs/culprit-in-app-brand-requirements.md', 'a brand spec'],
    ['docs/culprit-rename-requirements.md', 'a brand spec'],
    ['docs/culprit-icon-brand-direction.md', 'the brand direction, by name'],
    ['docs/nyx-competitive-landscape-refresh-2026-06.md', 'the strategy doc, by name'],
    ['docs/nyx-research-v1_0.md', 'the frozen research brief, by name'],
  ])('%s holds by rule 5 (%s)', (f) => {
    expect(fileHold(f)).toBe('a rule, reviewer or skill that clinical or privacy work is held to');
    expect(selfMerge(input({ files: [f] })).verdict).toBe('held');
  });

  // CUL-3014 split the table: planning rows stay in CLAUDE.md, surface rows moved to specs.md.
  it("every doc the Read These tables name holds, read from CLAUDE.md and .claude/rules/specs.md", () => {
    const md = fs.readFileSync(path.join(__dirname, '../../CLAUDE.md'), 'utf8');
    const specs = fs.readFileSync(path.join(__dirname, '../../.claude/rules/specs.md'), 'utf8');
    const table = md.slice(md.indexOf('## Read These Before Writing Any Code'), md.indexOf('## The Product Team')) + specs.slice(specs.indexOf('| Document |'));
    // Exempt: the working-state table and a mock the Ask row points at, neither a standard.
    const exempt = new Set(['docs/open-questions.md', 'docs/ask-mockups.html']);
    // A bare name (`nyx-vet-contacts-requirements.md`) is a doc too; it gains its folder.
    const named = [...table.matchAll(/`((?:docs\/)?[\w-][\w./-]*\.(?:md|html|sql))`/g)].map((m) => (m[1].startsWith('docs/') ? m[1] : `docs/${m[1]}`));
    const docs = [...new Set(named)].filter((d) => !exempt.has(d));
    expect(docs.length).toBeGreaterThan(30);
    expect(docs.filter((d) => fileHold(d) === null)).toEqual([]);
  });

  it('a clinical spec keeps its by-name reason, inside the requirements glob or outside it', () => {
    expect(fileHold('docs/nyx-diet-trial-requirements.md')).toMatch(/^a spec or doc over a clinical surface/);
    expect(fileHold('docs/diet-trial-preship-review-2026-07.md')).toMatch(/^a spec or doc over a clinical surface/);
  });

  it.each([['docs/git-first-aid.md'], ['docs/open-questions.md'], ['docs/secrets-register.md'], ['docs/sessions/2026-12-06-x.md'], ['docs/personas-notes/x.md'], ['docs/nyx-chart-standard-mock.html'], ['docs/nyx-competitive-landscape-v1_0.md']])(
    '%s stays open (working state, not a standard)',
    (f) => {
      expect(fileHold(f)).toBeNull();
    },
  );

  it('a product file OPEN_PRODUCT does not name holds, and any changed product line with a clinical word adds its reason, JSX text and split template lines included', () => {
    const file = 'lib/fonts.ts';
    expect(selfMerge(input({ files: [file] })).lifted).toEqual(['lib/fonts.ts: product code OPEN_PRODUCT does not name (a screen or a mechanic)']);
    for (const line of ["  title: 'Vomiting three times today',", '<Text>No need to call the vet</Text>', '  eating normally', "const copy = 'No concerns today';"]) {
      const r = selfMerge(input({ files: [file], changedLines: [{ file, line }] }));
      expect(r.lifted).toContain('lib/fonts.ts: a changed line holds a clinical word (owner or vet facing health text)');
    }
    expect(selfMerge(input({ files: [file], changedLines: [{ file, line: 'const size = 14;' }] })).lifted).toHaveLength(1);
  });

  it('a held label holds whatever the paths, however it is spelled; Gate: deploy alone does not', () => {
    for (const l of ['Gate: clinical', 'gate:privacy', 'Live harm', 'Live-harm', 'live_harm', 'Area: Privacy/RLS', 'Area: Correctness']) {
      expect(selfMerge(input({ labels: [l] })).verdict).toBe('held');
    }
    expect(selfMerge(input({ labels: ['Gate: deploy', 'Area: Copy/Voice'] })).verdict).toBe('open');
  });

  it('labels not passed hold: a Live harm label must never be unread', () => {
    const r = selfMerge(input({ labels: null }));
    expect(r.verdict).toBe('held');
    expect(r.lifted[0]).toMatch(/labels were not passed/);
  });

  it('every function deployed today is on the list, and an unlisted one holds', () => {
    expect(Object.keys(FUNCTIONS)).toEqual(expect.arrayContaining(['analyze-stool', 'analyze-vomit', 'ask', 'delete-account', 'generate-report', 'generate-signal', 'report-visit-link', '_shared']));
    expect(fileHold('supabase/functions/brand-new/index.ts')).toMatch(/does not name \(brand-new\)/);
    expect(fileHold('supabase/config.toml')).toMatch(/does not place/);
  });
});

describe('the opened product files (CUL-2911: the PM ruled list A on 2026-11-28; two adversarial passes cut it to one)', () => {
  const OPENED = ['lib/fabFootprint.ts'];

  it('OPEN_PRODUCT is exactly the one that survived both passes, with its reason', () => {
    expect(Object.keys(OPEN_PRODUCT).sort()).toEqual([...OPENED].sort());
    for (const f of OPENED) expect(OPEN_PRODUCT[f]).toMatch(/\w/);
  });

  // One test per entry: the file merges itself alone, and so does its test file.
  it.each(OPENED)('%s opens, and its test with it', (f) => {
    expect(fileHold(f)).toBeNull();
    const test = f.replace(/(\.tsx?)$/, '.test$1');
    expect(fileHold(test)).toBeNull();
    expect(selfMerge(input({ files: [f, test], changedLines: [{ file: f, line: 'const gap = theme.space.md;' }] }))).toEqual({ verdict: 'open', reasons: [], lifted: [], deploys: false });
  });

  it.each(OPENED)('%s still holds on a changed line with a clinical word', (f) => {
    const r = selfMerge(input({ files: [f], changedLines: [{ file: f, line: "if (kind === 'vomit') return null;" }] }));
    expect(r.lifted).toEqual([`${f}: a changed line holds a clinical word (owner or vet facing health text)`]);
  });

  // The pass's first break: a new import carries behaviour with no clinical word in it.
  it.each(OPENED.flatMap((f) => [
    [f, "import { useSnackbarStore } from '../../store/snackbarStore';"],
    [f, "  import { usePetStore } from '../store/petStore';"],
    [f, "export { hide } from '../ui/Snackbar';"],
    [f, "const s = require('../../store/syncStore');"],
    [f, "const m = await import('../store/aiConsentStore');"],
    [f, "import type { Pet } from '../types';"],
    [f, '  useSnackbarStore,'],
    [f, '  usePetStore as pets'],
    [f, "} from '../../store/snackbarStore';"],
    [f, ";import { useSnackbarStore } from '../store/snackbarStore';"],
    [f, 'export const X = 1; import s from "../store/syncStore";'],
    [f, "/* */ import s from '../store/syncStore';"],
    [f, 'const r = require'],
    [f, "  ('../store/x');"],
    [f, "  '../../store/snackbarStore';"],
    [f, '  useSnackbarStore, usePetStore,'],
    [f, '  useSnackbarStore, // layout'],
    [f, "const s = eval('requ' + 'ire');"],
    [f, 'const s = globalThis.__store;'],
    [f, "const g = Function('return this')();"],
  ]))('%s holds when it changes an import: %s', (f, line) => {
    const r = selfMerge(input({ files: [f], changedLines: [{ file: f, line }] }));
    expect(r.verdict).toBe('held');
    expect(r.lifted).toEqual([`${f}: an opened file changes an import (a new dependency is not what the PM opened)`]);
  });

  it('the import hold reads opened files only, and not a line that merely mentions imports', () => {
    const f = 'lib/fabFootprint.ts';
    expect(selfMerge(input({ files: [f], changedLines: [{ file: f, line: '// the imported inset is 88' }, { file: f, line: 'export const FLOOR = 88;' }] })).verdict).toBe('open');
    expect(selfMerge(input({ files: ['docs/git-first-aid.md'], changedLines: [{ file: 'docs/git-first-aid.md', line: "import x from 'y';" }] })).verdict).toBe('open');
  });

  it('an opened file never opens the rest of its PR', () => {
    expect(selfMerge(input({ files: ['lib/fabFootprint.ts', 'components/ui/Snackbar.tsx'] })).verdict).toBe('held');
  });

  // The five the PM ruled and the pass broke, the files that passed the brief's test but the
  // team held, and the neighbours of the opened ones: none opens.
  it.each([
    ['components/motion/runRevealMotion.ts', "owns Home's scroll; one line opens Home below its warning card (pass 2)"],
    ['components/motion/sheetMotion.ts', "the failed-save snackbar's fade-in (pass)"],
    ['components/ui/LayoutColumn.tsx', 'hosts the log sheet and the failed report-keep notice (pass)'],
    ['components/surfaces/waits/ColdStartSilhouette.tsx', 'draws over Home and the snackbar (pass)'],
    ['app/onboarding/_layout.tsx', 'one redirect skips the vet disclaimer (pass)'],
    ['components/ui/IdentityRow.tsx', "renders the pet's name (pass)"],
    ['components/ui/Snackbar.tsx', 'every failed save'],
    ['lib/layoutCaps.ts', "Home's layout caps"],
    ['components/home/homeFeedLayout.ts', 'Home composition'],
    ['components/historyV2/HistoryList.tsx', 'a list of health records'],
    ['components/historyV2/TypeSheet.tsx', 'a History filter'],
    ['app/(tabs)/_layout.tsx', 'auth, AI consent and the sync banner'],
    ['components/ColdStartOverlay.tsx', 'reads sync'],
    ['components/motion/warningArrivalMotion.ts', 'a motion file'],
    ['components/ui/SegmentedControl.tsx', "in reap-report-drafts' closure"],
    ['lib/fabFootprint.extra.ts', 'a name that only starts like an opened one'],
  ])('%s stays held (%s)', (f) => {
    expect(fileHold(f)).not.toBeNull();
  });
});

describe('a deploying copy change does qualify, for a function the PM has opened', () => {
  const copy = {
    files: ['docs/git-first-aid.md', 'docs/sessions/2026-11-25-x.md'],
    deploys: ['notify'],
    changedLines: [{ file: 'docs/git-first-aid.md', line: 'That did not save. Try again.' }],
  };
  // Every path a deploy reads (supabase/, lib/, constants/) holds today, so this is the
  // verdict's arithmetic, not a case main can produce until the PM opens a file and a function.
  it('a copy change on open paths merges itself, deploy and all, when OPEN_FUNCTIONS names the function', () => {
    expect(selfMerge(input({ ...copy, openFunctions: { notify: 'opened by the PM (test)' } }))).toEqual({ verdict: 'open', reasons: [], lifted: [], deploys: true });
  });

  it('today no function is open, since every one is clinical or privacy, so the same change holds', () => {
    expect(OPEN_FUNCTIONS).toEqual({});
    const r = selfMerge(input({ ...copy, deploys: ['generate-signal'] }));
    expect(r.verdict).toBe('held');
    expect(r.lifted).toEqual([expect.stringMatching(/^deploys generate-signal: clinical \(the detection engine\); a deploy merges itself only for a function OPEN_FUNCTIONS names$/)]);
  });

  it('a deploy the check could not read, or that main owes, holds', () => {
    const r = selfMerge(input({ deploys: [], deployUnread: "main's last deploy run did not pass" }));
    expect(r.verdict).toBe('held');
    expect(r.deploys).toBe(true);
  });
});

describe('the gate and the paths the list cannot place', () => {
  it.each([
    ['.claude/hooks/productionGate.ts'],
    ['.claude/settings.json'],
    ['.github/workflows/ci.yml'],
    ['.github/workflows/edge-deploy.yml'],
    ['scripts/steward/merge-check.sh'],
    ['scripts/steward/selfMerge.ts'],
    ['scripts/kept/kept.ts'],
    ['scripts/edge-deploy/plan.ts'],
    ['.claude/skills/steward/SKILL.md'],
    ['.claude/commands/dispatch.md'],
    ['package.json'],
    ['guards/mergeCheck.test.ts'],
  ])('%s is the gate\'s own file', (f) => {
    expect(fileHold(f)).toBe("the gate's own files");
  });

  it('a path nothing places holds; prose at the root and tooling do not', () => {
    expect(fileHold('types/far.ts')).toMatch(/does not know/);
    expect(fileHold('scripts/backfill-weights.ts')).not.toBeNull();
    expect(fileHold('lib/brandNewThing.ts')).toMatch(/cannot place/);
    for (const f of ['README.md', 'notes.txt', 'docs/sessions/x.md', 'docs/git-first-aid.md', 'scripts/web-capture/run.ts', 'guards/claudeMdBudget.test.ts']) {
      expect(fileHold(f)).toBeNull();
    }
  });

  it('nothing to land is never open', () => {
    expect(selfMerge(input({ files: [] })).verdict).toBe('held');
  });
});

describe('the 1.2.0 checkpoint', () => {
  const deploying = input({ deploys: ['notify'], openFunctions: { notify: 'test' } });
  it('once the first public build ships, a change that deploys waits for the PM', () => {
    const r = selfMerge({ ...deploying, release: SHIPPED });
    expect(r.verdict).toBe('held');
    expect(r.reasons).toEqual([expect.stringMatching(/^the 1\.2\.0 checkpoint/)]);
  });

  it('a change that deploys nothing carries on, and a reconfirmation reopens deploys', () => {
    expect(selfMerge({ ...input(), release: SHIPPED }).verdict).toBe('open');
    expect(selfMerge({ ...deploying, release: RECONFIRMED }).verdict).toBe('open');
    expect(selfMerge({ ...input({ deployUnread: 'helper exited 1' }), release: SHIPPED }).reasons).toContainEqual(expect.stringMatching(/^the 1\.2\.0 checkpoint/));
  });

  it('the shipped constants are the ones the gate reads, and they say not yet', () => {
    expect(RELEASE).toEqual({ shipped: PUBLIC_BUILD_SHIPPED, reconfirmed: DEPLOY_SELF_MERGE_RECONFIRMED });
    expect(PUBLIC_BUILD_SHIPPED).toBe(false);
    expect(selfMerge({ ...deploying, release: undefined }).verdict).toBe('open');
  });
});

describe('`apply` is the merge word for a migration PR', () => {
  const mig = ['supabase/migrations/095_add_x.sql'];
  it('an applied, green migration PR merges on `apply` alone', () => {
    expect(selfMerge(input({ files: mig, applied: '095' }))).toEqual({ verdict: 'open', reasons: [], lifted: [], deploys: false });
    expect(selfMerge(input({ files: [...mig, 'docs/sessions/2026-11-25-x.md'], applied: '95' })).verdict).toBe('open');
  });

  it('an unapplied one does not, numbered or not', () => {
    expect(selfMerge(input({ files: ['scripts/backfill/fix.sql'] })).verdict).toBe('held');
    const r = selfMerge(input({ files: mig }));
    expect(r.verdict).toBe('held');
    expect(r.reasons).toEqual(["supabase/migrations/095_add_x.sql: a migration (merges on the PM's `apply <NNN>`)"]);
  });

  it('`apply` covers that number only, and a PR that is only that migration', () => {
    expect(selfMerge(input({ files: mig, applied: '096' })).reasons[0]).toMatch(/does not name this landing's migration \(95\)/);
    expect(selfMerge(input({ files: [...mig, 'docs/git-first-aid.md'], applied: '095' })).reasons[0]).toMatch(/covers a migration PR alone/);
    expect(selfMerge(input({ files: [...mig, 'supabase/migrations/096_y.sql'], applied: '095' })).verdict).toBe('held');
    expect(selfMerge(input({ files: [...mig, 'supabase/migrations/095_z.sql'], applied: '095' })).reasons[0]).toMatch(/covers one migration, and this landing carries 2/);
    expect(selfMerge(input({ files: ['docs/git-first-aid.md'], applied: '095' })).reasons[0]).toMatch(/does not carry/);
    expect(selfMerge(input({ files: ['scripts/backfill/fix.sql'], applied: '095' })).verdict).toBe('held');
  });

  it('`apply` does not open a migration PR whose labels say clinical', () => {
    expect(selfMerge(input({ files: mig, applied: '095', labels: ['Gate: clinical'] })).verdict).toBe('held');
  });
});

// A12 (CUL-2994; amended A19 and A20): the lifted rules send a landing to its reviews and its
// plan; the kept ones hold whatever the reviews say.
describe('A12: product paths open on their reviews and plan', () => {
  const plan = '**Plan** — PR-99.\n\n**Files.** Edited: `lib/visitBooking.ts`, `components/vet/BookSheet.tsx`.\n\n**Reviews.** `adversarial-reviewer` on the gate.';
  const PASS2 = 'Review: adversarial-reviewer · PASS · at abc1234 · pass 2 of 2';
  const body = (...lines: string[]) => `## What changed\n\nWhy.\n\n## Definition of Done\n\nCI: green\n${lines.join('\n')}\n`;
  const files = ['lib/visitBooking.ts', 'components/vet/BookSheet.tsx'];
  const reviewed = (over: Partial<SelfMergeInput> = {}) => input({ files, plan, body: body(PASS2), afterReview: { abc1234: [] }, ...over });

  it('a product change whose named review ended PASS at the head merges itself, words, labels and deploys included', () => {
    const r = selfMerge(reviewed());
    expect(r).toEqual({ verdict: 'open', reasons: [], lifted: expect.arrayContaining([expect.stringMatching(/^lib\/visitBooking\.ts: /)]), deploys: false });
    const loud = selfMerge(reviewed({ labels: ['Live harm', 'Gate: clinical'], changedLines: [{ file: files[0], line: "title: 'Vomiting'" }], deploys: ['generate-signal'] }));
    expect(loud.verdict).toBe('open');
    expect(loud.lifted).toEqual(expect.arrayContaining(['a named issue is labelled Live harm', expect.stringMatching(/^deploys generate-signal/)]));
    expect(selfMerge(reviewed({ labels: null })).verdict).toBe('open');
  });

  it('a landing no lifted rule touches needs no review line (what opens today stays open)', () => {
    expect(selfMerge(input({ files: ['docs/git-first-aid.md', 'README.md'] }))).toEqual({ verdict: 'open', reasons: [], lifted: [], deploys: false });
  });

  // The kept holds: every one holds with a clean PASS at the head and the file in the plan.
  it.each([
    ['scripts/steward/selfMerge.ts', /the gate's own files/],
    ['.claude/commands/wrap.md', /the gate's own files/],
    ['supabase/functions/deploy-manifest.json', /the gate's own files/],
    ['supabase/migrations/130_x.sql', /a migration/],
    ['CLAUDE.md', /a rule, reviewer or skill/],
    ['.claude/agents/adversarial-reviewer.md', /a rule, reviewer or skill/],
    ['docs/personas.md', /a rule, reviewer or skill/],
    ['guards/symptomLists.test.ts', /a guard/],
    ['docs/nyx-diet-trial-requirements.md', /a spec or doc over a clinical surface/],
    ['docs/research/feline-intake.md', /a clinical research brief/],
    ['supabase/config.toml', /does not place/],
  ])('%s holds whatever its reviews say', (f, why) => {
    const r = selfMerge(reviewed({ files: [...files, f], plan: `${plan}\nAlso \`${f}\`.` }));
    expect(r.verdict).toBe('held');
    expect(r.reasons).toEqual([expect.stringMatching(why)]);
  });

  // CUL-3709. What the change did to the guard is guardChange.test.ts's; this is the rule over it.
  describe('rule 12: a new guard, or one whose comments changed', () => {
    const G = 'guards/signalLastWord.test.ts';
    const HEAD = 'abc1234'.padEnd(40, '0');
    const line = (o: { file?: string; verdict?: string; at?: string; main?: string; now?: string; planted?: string } = {}) =>
      `Guard: ${o.file ?? G} · adversarial-reviewer · ${o.verdict ?? 'PASS'} · at ${o.at ?? 'abc1234'} · main ${o.main ?? 'fff9999'} · passes now: ${o.now ?? 'none'} · planted: ${o.planted ?? '2, caught: 2: a reader that never asks, a reader listed twice'}`;
    const guard = (over: Partial<SelfMergeInput> = {}, lines = [line()]) =>
      selfMerge(reviewed({ files: [...files, G], plan: `${plan}\nAlso \`${G}\`.`, body: body(PASS2, ...lines), head: HEAD, guards: { [G]: null }, guardsSince: { fff9999: [] }, ...over }));
    const holds = (r: ReturnType<typeof selfMerge>, why: RegExp) => {
      expect(r.verdict).toBe('held');
      expect(r.reasons).toEqual([expect.stringMatching(why)]);
    };

    it('opens when its reader passed it at the commit that merges', () => {
      const r = guard();
      expect(r.reasons).toEqual([]);
      expect(r.lifted).toContain(`${G}: a guard that is new, or changed in its comments alone, and its reader found nothing main caught passing now`);
    });
    it('a change the script half holds stays held whatever the line says', () => {
      holds(guard({ guards: { [G]: 'it is deleted, or moved' } }), /a guard test: it is deleted, or moved$/);
    });
    it('a guard nobody compared holds', () => {
      holds(guard({ guards: undefined }), /what changed in it was not read$/);
      holds(guard({ guards: { 'guards/other.test.ts': null } }), /what changed in it was not read$/);
    });
    it('no line, or a line for another guard, holds', () => {
      holds(guard({}, []), /has no `Guard:` line for it$/);
      // A misspelled name beside a PASS may be the line that failed (adversarial pass 1).
      for (const l of [[line({ file: 'guards/other.test.ts' })], [line(), line({ file: 'guards/signalLastWords.test.ts', verdict: 'FAIL' })]]) holds(guard({}, l), /names guards\/\w+\.test\.ts, which this does not change$/);
    });
    it('a line that fails, counts anything, or read another commit holds', () => {
      holds(guard({}, [line({ verdict: 'FAIL' })]), /ended FAIL$/);
      holds(guard({}, [line({ now: '2' })]), /says 2 it caught on main pass now$/);
      holds(guard({}, [line({ at: 'abc9999' })]), /read abc9999, and abc123400 is what merges$/);
      holds(guard({ head: undefined }), /the commit that merges was not read$/);
      for (const two of [[line(), line({ verdict: 'FAIL' })], [line({ verdict: 'FAIL' }), line()]]) holds(guard({}, two), /ended FAIL$/);
    });
    it('a main that changed that guard or a shared helper since holds, and another guard there does not', () => {
      holds(guard({ guardsSince: { fff9999: [G] } }), /compared with main at fff9999, and main has changed guards\/signalLastWord/);
      holds(guard({ guardsSince: { fff9999: ['guards/blankComments.ts'] } }), /main has changed guards\/blankComments\.ts since$/);
      holds(guard({ guardsSince: { fff9999: 'is not on main' } }), /compared with, fff9999, is not on main$/);
      holds(guard({ guardsSince: {} }), /compared with, fff9999, was not read$/);
      expect(guard({ guardsSince: { fff9999: ['guards/other.test.ts'] } }).reasons).toEqual([]);
    });
    it.each([
      ['- ' + line()],
      ['**Guard:** ' + line().slice(7)],
      ['`' + line() + '`'],
      ...['none', 'I did not plant anything in it', 'skipped, there was nothing to break', 'read only, tests were green', '0, caught: 0: nothing at all', '2: two causes', '2, caught: 2: <each thing planted>', '2, caught: 2: -'].map((planted) => [line({ planted })]),
      [`Guards: ${G} · FAIL`],
      [`Guard - ${G} · FAIL`],
      [line({ now: '0' })],
      [line().replace('adversarial-reviewer', 'code-reviewer')],
      [line().replace(' · main fff9999', '')],
      ['The guard passes now: none, as read.'],
    ])('a line in any other form holds: %s', (l) => {
      holds(guard({}, [l]), /a `Guard:` line the gate cannot read/);
      holds(guard({}, [line(), l]), /a `Guard:` line the gate cannot read/);
    });
    it('any other words that say it failed hold, and a run that passed is only prose', () => {
      for (const l of ['| guards/signalLastWord.test.ts | fail |', '(signalLastWord.test.ts): FAIL', 'guards/signalLastWord.test.ts failed the read: two cases pass now that did not', 'The signalLastWord guard FAILED its read', 'Guard read at abc1234: FAIL', 'The guard read did not pass.']) holds(guard({}, [line(), l]), /the body says it failed: /);
      expect(guard({}, [line(), 'Ran `guards/signalLastWord.test.ts`: PASS.', '`guards/other.test.ts` fails on main.']).reasons).toEqual([]);
    });
    it('fewer caught than planted holds', () => {
      holds(guard({}, [line({ planted: '3, caught: 2: a reader that never asks' })]), /caught 2 of the 3 planted$/);
    });
    it('and it answers to the plan and its reviews, alone in a PR too', () => {
      holds(guard({ plan }), /rule 11: outside the plan's files: guards\/signalLastWord/);
      const alone = { files: [G], plan: `**Plan** Edit \`${G}\`. **Reviews.** \`adversarial-reviewer\`.` };
      expect(guard(alone).reasons).toEqual([]);
      holds(guard({ ...alone, body: body(line()) }), /is named in the plan and the body has no `Review:` line/);
      holds(guard({ ...alone, body: null }), /PR body was not read|no body/);
    });
    it('every guard a landing changes needs its own', () => {
      const H = 'guards/haptics.test.ts';
      const two = { files: [...files, G, H], plan: `${plan}\nAlso \`${G}\` and \`${H}\`.`, guards: { [G]: null, [H]: null } };
      holds(guard(two), /^guards\/haptics\.test\.ts: a guard test: it is new, or its comments alone changed, and the body has no/);
      expect(guard(two, [line(), line({ file: H })]).reasons).toEqual([]);
    });
    it('never lifts a file of the gate, whatever it is handed', () => {
      const M = 'guards/mergeCheck.test.ts';
      holds(guard({ files: [...files, M], guards: { [M]: null } }, [line({ file: M })]), /the gate's own files/);
    });
    it('reads the line as the steward skill writes it', () => {
      const form = /`(Guard: <file>[^`]*)`/.exec(fs.readFileSync(path.resolve(__dirname, '../../.claude/skills/steward/SKILL.md'), 'utf8'))?.[1] ?? '';
      const l = form.replace('<file>', G).replace('PASS|FAIL', 'PASS').replace('<sha>', 'abc1234').replace('<sha>', 'fff9999').replace('none|<n>', 'none').replace('<n>, caught: <n>', '3, caught: 3').replace(/<each[^>]*>/, 'one cause in the strip');
      expect(guardLines(l)).toEqual({ lines: [{ file: G, verdict: 'PASS', at: 'abc1234', main: 'fff9999', passes: 0, planted: 3, caught: 3 }], bad: [] });
    });
  });

  it('the 1.2.0 checkpoint and an unread deploy hold whatever the reviews say', () => {
    expect(selfMerge(reviewed({ deploys: ['generate-signal'], release: SHIPPED })).reasons).toEqual([expect.stringMatching(/^the 1\.2\.0 checkpoint/)]);
    expect(selfMerge(reviewed({ deployUnread: 'helper exited 1' })).reasons).toEqual([expect.stringMatching(/unread or owed/)]);
  });

  describe('rule 10: the fixed verdict line', () => {
    const held = (over: Partial<SelfMergeInput>, why: RegExp) => {
      const r = selfMerge(reviewed(over));
      expect(r.verdict).toBe('held');
      expect(r.reasons).toContainEqual(expect.stringMatching(why));
    };
    it('no plan, no body, or a plan naming no review holds (A19)', () => {
      held({ plan: null }, /no plan was passed/);
      held({ plan: undefined }, /no plan was passed/);
      held({ body: null }, /PR body was not read/);
      held({ plan: '**Plan** — edit `lib/visitBooking.ts` and `components/vet/BookSheet.tsx`.' }, /the plan names no review/);
    });
    it('a named review with no line holds, prose verdicts included', () => {
      held({ body: body('Adversarial: PASS at abc1234, pass 2 of 2. Tried X, held.') }, /adversarial-reviewer is named in the plan and the body has no `Review:` line/);
      held({ plan: `${plan} \`rls-privacy-reviewer\` too.` }, /rls-privacy-reviewer is named/);
    });
    it('the last pass decides; FAIL and BROKEN hold, and so does the louder line at a tie', () => {
      held({ body: body('Review: adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2') }, /ended FAIL \(pass 2 of 2\)/);
      held({ body: body('Review: adversarial-reviewer · BROKEN · at abc1234 · pass 1 of 2') }, /ended BROKEN/);
      held({ body: body(PASS2.replace('pass 2', 'pass 1'), 'Review: adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2') }, /ended FAIL/);
      held({ body: body(PASS2, 'Review: adversarial-reviewer · BROKEN · at abc1234 · pass 2 of 2') }, /ended BROKEN/);
      expect(selfMerge(reviewed({ body: body('Review: adversarial-reviewer · FAIL · at abc1234 · pass 1 of 2', PASS2) })).verdict).toBe('open');
    });
    // Adversarial pass 1 (CUL-2994): an amended plan's second Reviews part was never read.
    it('every Reviews part of an amended plan names its reviews', () => {
      const amended = (sep: string) => `**Plan** Edit \`lib/visitBooking.ts\` and \`components/vet/BookSheet.tsx\`.\n**Reviews.** \`code-reviewer\`.\n${sep}\n**Plan, amended** a threshold too.\n**Reviews.** \`code-reviewer\`, \`adversarial-reviewer\`.`;
      for (const sep of ['<!-- comment CUL-1 2026-12-06T00:00:00Z -->', '---', '']) {
        held({ plan: amended(sep), body: body('Review: code-reviewer · PASS · at abc1234 · pass 1 of 1') }, /adversarial-reviewer is named in the plan/);
      }
    });
    it('a review whose lines disagree on its passes, or an adversarial pass past two, holds', () => {
      held({ body: body('Review: adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2', 'Review: adversarial-reviewer · PASS · at abc1234 · pass 3 of 3') }, /past the two pass cap/);
      held({ body: body('Review: adversarial-reviewer · FAIL · at abc1234 · pass 1 of 1', PASS2) }, /disagree on its number of passes \(1, 2\)/);
    });
    // Adversarial pass 2 (CUL-2994): reviews named in plain words, under their own head, or in
    // an amendment's list item are required too.
    it.each([
      ['**Reviews.** `code-reviewer`, PM feature review.', /pm-feature-review is named/],
      ['**Reviews.** `code-reviewer`, RLS reviewer.', /rls-privacy-reviewer is named/],
      ['**Reviews.** `code-reviewer`, adversarial-review.', /adversarial-reviewer is named/],
      ['**Reviews.** `code-reviewer`.\n**Adversarial review.** two passes.', /adversarial-reviewer is named/],
      ['**Reviews.** `code-reviewer`.\n- **Reviews.** add the Biostatistician falsification.', /adversarial-reviewer is named/],
    ])('a review the plan names in its own words is required: %s', (reviews, why) => {
      held({ plan: `**Plan** Edit \`lib/visitBooking.ts\` and \`components/vet/BookSheet.tsx\`.\n${reviews}`, body: body('Review: code-reviewer · PASS · at abc1234 · pass 1 of 1') }, why);
    });
    it.each([['1. Review: adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2'], ['_Review:_ adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2'], ['Pass 2 Review: adversarial-reviewer · FAIL'], ['Code review: done']])(
      'a line carrying `Review:` anywhere that is not the fixed line holds: %s',
      (line) => {
        held({ body: body(PASS2, line) }, /a `Review:` line the gate cannot read/);
      },
    );
    it.each([['The clinical audit signs off first.'], ['A red-team of the gate.'], ['Dr. Chen reviews the copy.']])('a review the gate cannot place holds: %s', (sentence) => {
      held({ plan: `${plan}\n${sentence}` }, /names a review the gate cannot place/);
    });
    it('the replay reads every Reviews part of an amended plan', () => {
      expect(namedReviews('**Reviews.** `code-reviewer`.\n<!-- comment CUL-1 x -->\n**Reviews.** `adversarial-reviewer`.')).toEqual(['adversarial-reviewer', 'code-reviewer']);
    });
    it('a FAIL from a review the plan did not name still holds', () => {
      held({ body: body(PASS2, 'Review: rls-privacy-reviewer · FAIL · at abc1234 · pass 1 of 1') }, /rls-privacy-reviewer ended FAIL/);
    });
    it.each([
      ['- Review: adversarial-reviewer · PASS · at abc1234 · pass 2 of 2'],
      ['**Review:** adversarial-reviewer · PASS · at abc1234 · pass 2 of 2'],
      ['`Review: adversarial-reviewer · PASS · at abc1234 · pass 2 of 2`'],
      ['Review: adversarial reviewer · PASS · at abc1234 · pass 2 of 2'],
      ['Review: adversarial-reviewer · PASS · at ABC1234 · pass 2 of 2'],
      ['Review: adversarial-reviewer · PASS · at abc1234 · pass 3 of 2'],
      ['Review: adversarial-reviewer · PASS · at abc1234 · pass 2 of 2 · one QUIET residual'],
      ['Review: adversarial-reviewer · PASSED · at abc1234 · pass 2 of 2'],
      ['review: adversarial-reviewer · PASS · at abc1234 · pass 2 of 2'],
    ])('a line that does not parse holds, beside a good one: %s', (line) => {
      held({ body: body(PASS2, line) }, /a `Review:` line the gate cannot read/);
    });
    it('a verdict told in another form is a line the gate cannot read (CUL-3385)', () => {
      for (const l of ['**Review**: rls-privacy-reviewer FAIL', 'Review (rls-privacy-reviewer): FAIL', '| Review | FAIL |']) held({ body: body(PASS2, l) }, /line the gate cannot read/);
      expect(reviewLines('Review the PASS rate.\nReviewers read it.\nThe review found one FAIL.').bad).toEqual(['Review the PASS rate.']);
    });
    it('the parse reads each part of the line', () => {
      expect(reviewLines(`x\n${PASS2}\r\nReview: code-reviewer · BROKEN · at ${'f'.repeat(40)} · pass 1 of 1`)).toEqual({
        lines: [
          { review: 'adversarial-reviewer', verdict: 'PASS', sha: 'abc1234', pass: 2, of: 2 },
          { review: 'code-reviewer', verdict: 'BROKEN', sha: 'f'.repeat(40), pass: 1, of: 1 },
        ],
        bad: [],
      });
    });
    it('a review whose commit is not the head holds unless only tests changed after it', () => {
      held({ afterReview: {} }, /commit abc1234 was not read/);
      held({ afterReview: { abc1234: 'is not a commit on this branch' } }, /commit abc1234 is not a commit on this branch/);
      held({ afterReview: { abc1234: ['lib/visitBooking.test.ts', 'lib/visitBooking.ts'] } }, /read abc1234, and lib\/visitBooking\.ts changed after it/);
      expect(selfMerge(reviewed({ afterReview: { abc1234: ['lib/visitBooking.test.ts', 'components/vet/BookSheet.test.tsx'] } })).verdict).toBe('open');
    });
  });

  // CUL-3385: one fresh read of the fix in place of the PM's word on a failed last pass.
  describe('rule 10: the second look at a fix', () => {
    const PASS1 = 'Review: adversarial-reviewer · FAIL · at 0dd1234 · pass 1 of 2';
    const FAIL2 = 'Review: adversarial-reviewer · FAIL · at abc1234 · pass 2 of 2';
    const LOOK = 'Second look: adversarial-reviewer · PASS · fix abc1234..def5678 · main fff9999 · quieter: none · louder: none · same: none';
    const HEAD = `def5678${'0'.repeat(33)}`;
    const fixed = (lines: string[], over: Partial<SelfMergeInput> = {}) =>
      selfMerge(reviewed({ body: body(...lines), afterReview: { '0dd1234': files, abc1234: files, def5678: [] }, fixes: { 'abc1234..def5678': [files[0]] }, head: HEAD, mainSince: { fff9999: [] }, ...over }));
    const holds = (lines: string[], why: RegExp, over: Partial<SelfMergeInput> = {}) => {
      const r = fixed(lines, over);
      expect(r.verdict).toBe('held');
      expect(r.reasons).toContainEqual(expect.stringMatching(why));
    };

    it('a failed last pass merges itself once the fix is passed, and never without that', () => {
      expect(fixed([PASS1, FAIL2, LOOK])).toEqual(expect.objectContaining({ verdict: 'open', reasons: [] }));
      expect(fixed([FAIL2, LOOK]).verdict).toBe('open');
      expect(fixed([FAIL2.replace('FAIL', 'BROKEN'), LOOK]).verdict).toBe('open');
      holds([PASS1, FAIL2], /^rule 10: review adversarial-reviewer ended FAIL \(pass 2 of 2\)$/);
      // Either sha may be the longer spelling of the one commit.
      expect(fixed([FAIL2.replace('abc1234', 'abc12345'), LOOK], { afterReview: { abc12345: files, def5678: [] } }).verdict).toBe('open');
      expect(fixed([FAIL2, LOOK.replace('abc1234', 'abc12345')], { fixes: { 'abc12345..def5678': files } }).verdict).toBe('open');
    });
    it('a look that fails, or leaves anything quieter than main, comes to the PM', () => {
      holds([FAIL2, LOOK.replace('PASS', 'FAIL')], /the second look at adversarial-reviewer's fix ended FAIL/);
      holds([FAIL2, LOOK.replace('quieter: none', 'quieter: 1')], /left 1 quieter than main, or not placed/);
      // A FAIL that names nothing quieter contradicts itself, so it is the PM's too.
      holds([FAIL2, LOOK.replace('PASS', 'FAIL').replace('same: none', 'same: 4')], /ended FAIL/);
      // And answers nothing: the FAIL it read still says so in its own words.
      for (const l of [LOOK.replace('PASS', 'FAIL'), LOOK.replace('quieter: none', 'quieter: 1')]) holds([FAIL2, l], /^rule 10: review adversarial-reviewer ended FAIL \(pass 2 of 2\)$/);
      // Also where a later full pass, or a change nobody failed, would open it alone.
      const PASSED = ['Review: adversarial-reviewer · PASS · at def5678 · pass 2 of 2'];
      expect(fixed(PASSED).verdict).toBe('open');
      expect(fixed([...PASSED, LOOK]).verdict).toBe('open');
      holds([...PASSED, LOOK.replace('PASS', 'FAIL')], /ended FAIL/);
      holds([...PASSED, LOOK.replace('quieter: none', 'quieter: 2')], /left 2 quieter than main/);
      holds([...PASSED, LOOK, LOOK], /follows one that passed/);
      holds([...PASSED, 'Second look: PASS'], /a `Second look:` line the gate cannot read/);
    });
    it('what is louder than main, or the same, opens (CUL-3706)', () => {
      for (const l of [LOOK.replace('louder: none', 'louder: 3'), LOOK.replace('same: none', 'same: 12'), LOOK.replace('louder: none', 'louder: 1').replace('same: none', 'same: 6')]) {
        expect(fixed([FAIL2, l])).toEqual(expect.objectContaining({ verdict: 'open', reasons: [] }));
        holds([FAIL2, l.replace('quieter: none', 'quieter: 1')], /left 1 quieter/);
      }
    });
    // Adversarial pass 1: main fixed what the look had called the same, and the branch had not.
    it('what is louder or the same is placed against one main, and holds once product code lands there', () => {
      const since = { mainSince: { fff9999: ['lib/oldRead.ts'] } };
      for (const l of [LOOK.replace('same: none', 'same: 1'), LOOK.replace('louder: none', 'louder: 1')]) {
        holds([FAIL2, l], /against main at fff9999, and main has changed lib\/oldRead\.ts since/, since);
        expect(fixed([FAIL2, l]).verdict).toBe('open');
      }
      expect(fixed([FAIL2, LOOK], since).verdict).toBe('open');
      holds([FAIL2, LOOK], /main it compared with, fff9999, was not read/, { mainSince: {} });
      holds([FAIL2, LOOK], /main it compared with, fff9999, is not on main/, { mainSince: { fff9999: 'is not on main' } });
    });
    // CUL-3707: a failed look is fixed and read again, at most twice, before the PM is asked.
    describe('the rounds after a failed look', () => {
      // Each look starts where the one before it ended, and the last ends at the head.
      const L1 = LOOK.replace('PASS', 'FAIL').replace('quieter: none', 'quieter: 1').replace('def5678', 'aaa1111');
      const L2 = L1.replace('abc1234..aaa1111', 'aaa1111..bbb2222');
      const L3 = L1.replace('abc1234..aaa1111', 'bbb2222..ccc3333');
      const pass = (l: string) => l.replace('FAIL', 'PASS').replace('quieter: 1', 'quieter: none').replace(/\.\.\w+/, '..def5678');
      const FIXES = { 'abc1234..aaa1111': [files[0]], 'aaa1111..bbb2222': [files[0]], 'aaa1111..def5678': [files[0]], 'bbb2222..ccc3333': [files[0]], 'bbb2222..def5678': [files[0]], 'ccc3333..def5678': [files[0]] };
      const BACK = { '0dd1234': [], abc1234: [], aaa1111: [], bbb2222: [] };
      const F = { fixes: FIXES, back: BACK };
      it('the second or the third look passing at the head opens it, and the last alone decides', () => {
        expect(fixed([PASS1, FAIL2, L1, pass(L2)], F)).toEqual(expect.objectContaining({ verdict: 'open', reasons: [] }));
        expect(fixed([PASS1, FAIL2, L1, L2, pass(L3)], F)).toEqual(expect.objectContaining({ verdict: 'open', reasons: [] }));
        // A verdict of PASS that leaves something quieter failed too, and earns a round.
        expect(fixed([FAIL2, L1.replace('FAIL', 'PASS'), pass(L2)], F).verdict).toBe('open');
        expect(fixed([FAIL2, L1, pass(L2.replace('aaa1111', 'aaa11112'))], { ...F, fixes: { ...FIXES, 'aaa11112..def5678': [files[0]] } }).verdict).toBe('open');
      });
      it('says which look failed, so a round left is told from none', () => {
        holds([FAIL2, L1], /fix ended FAIL \(look 1 of 3\)$/, F);
        holds([FAIL2, L1], /quieter than main, or not placed \(look 1 of 3\)$/, F);
        holds([FAIL2, L1, L2], /ended FAIL \(look 2 of 3\)$/, F);
        holds([FAIL2, L1, L2, L3], /ended FAIL \(look 3 of 3\)$/, F);
      });
      it('a fourth look never counts', () => {
        holds([FAIL2, L1, L2, L3, pass(L3.replace('bbb2222', 'ccc3333'))], /^rule 10: 4 second looks, and a change gets 3$/, F);
      });
      it('a chain with a look missing, out of order or rewritten holds', () => {
        holds([FAIL2, pass(L2)], /its fix starts at aaa1111, and the failed pass read abc1234/, F);
        holds([FAIL2, L1, pass(L3)], /second look 2 starts at bbb2222, and the one before it ended at aaa1111/, F);
        holds([FAIL2, pass(L2), L1], /second look 2 starts at abc1234/, F);
      });
      it('a look that passed earns no other, and neither does another agent\'s', () => {
        holds([FAIL2, pass(L1).replace('def5678', 'aaa1111'), pass(L2)], /second look 2 follows one that passed/, F);
        holds([FAIL2, L1, pass(L2).replace('adversarial', 'code')], /the fixes of two reviews, adversarial-reviewer and code-reviewer/, F);
      });
      it('the same code is never read again until it passes', () => {
        for (const f of [[], ['lib/visitBooking.test.ts'], ['docs/sessions/x.md']]) {
          holds([FAIL2, L1, pass(L2)], /the fix look 2 read changes no code of this PR but tests/, { back: BACK, fixes: { ...FIXES, 'aaa1111..def5678': f } });
          holds([FAIL2, L1, L2, pass(L3)], /the fix look 2 read changes no code of this PR but tests/, { back: BACK, fixes: { ...FIXES, 'aaa1111..bbb2222': f } });
          holds([FAIL2, L1, pass(L2)], /: its fix changes no file of this PR but tests/, { back: BACK, fixes: { ...FIXES, 'abc1234..aaa1111': f } });
        }
        holds([FAIL2, L1, pass(L2)], /the fix look 2 read was not read/, { back: BACK, fixes: { 'abc1234..aaa1111': [files[0]] } });
        holds([FAIL2, L1, pass(L2)], /the fix look 2 read runs backwards/, { back: BACK, fixes: { ...FIXES, 'aaa1111..def5678': 'runs backwards' } });
      });
      // Adversarial passes 1 and 2: each step changed something, and the last put back what had failed.
      it('nor is code a reader failed passed once a fix is backed out', () => {
        const back = (sha: string, was: string[] | string | undefined) => ({ ...F, back: { ...BACK, [sha]: was as string[] } });
        const why = (sha: string) => new RegExp(`${files[0].replace(/\\./g, '\\\\.')} at def5678 has back what a fix took out since ${sha}, which failed`);
        for (const sha of ['0dd1234', 'abc1234', 'aaa1111']) holds([PASS1, FAIL2, L1, pass(L2)], why(sha), back(sha, [files[0]]));
        holds([FAIL2, L1, L2, pass(L3)], why('bbb2222'), back('bbb2222', [files[0]]));
        holds([FAIL2, L1, pass(L2)], /what is back from abc1234, which failed, was not read/, back('abc1234', undefined));
        holds([FAIL2, L1, pass(L2)], /what is back from abc1234, which failed, could not be placed/, back('abc1234', 'could not be placed'));
        expect(fixed([FAIL2, L1, pass(L2)], back('abc1234', ['lib/visitBooking.test.ts'])).verdict).toBe('open');
        // One look alone, and a pass that was no failure, read as they did.
        expect(fixed([PASS1, FAIL2, LOOK], { back: undefined }).verdict).toBe('open');
        expect(fixed([PASS1.replace('FAIL', 'PASS'), FAIL2, L1, pass(L2)], back('0dd1234', undefined)).verdict).toBe('open');
      });
      it('a doc is no fix to code, so it buys no other read', () => {
        holds([FAIL2, L1, pass(L2)], /the fix look 2 read changes no code, only prose and tests/, { ...F, fixes: { ...FIXES, 'aaa1111..def5678': ['docs/open-questions.md', 'lib/visitBooking.test.ts'] } });
      });
      it('what an earlier look left louder or the same is stale once main has moved, whatever the last one counts', () => {
        const left = L1.replace('same: none', 'same: 2').replace('fff9999', 'eee9999');
        const since = (then?: string[] | string) => ({ ...F, mainSince: { fff9999: [], ...(then === undefined ? {} : { eee9999: then }) } });
        const why = /look 1 left 2 louder or the same, and main has changed lib\/oldRead\.ts since look 1/;
        for (const last of [pass(L2), pass(L2).replace('louder: none', 'louder: 1'), pass(L2).replace('same: none', 'same: 2')]) holds([FAIL2, left, last], why, since(['lib/oldRead.ts']));
        holds([FAIL2, left.replace('same: 2', 'same: none').replace('louder: none', 'louder: 2'), pass(L2)], why, since(['lib/oldRead.ts']));
        holds([FAIL2, left, pass(L2)], /and main was not read since look 1/, since());
        holds([FAIL2, left, pass(L2)], /and main was not read since look 1/, since('is not on main'));
        expect(fixed([FAIL2, left, pass(L2)], since([])).verdict).toBe('open');
        // With only something quieter left, and fixed, main has nothing to be ahead on.
        expect(fixed([FAIL2, L1.replace('fff9999', 'eee9999'), pass(L2)], since(['lib/oldRead.ts'])).verdict).toBe('open');
      });
      it('a round left is said only where another look could answer', () => {
        const said = (...lines: string[]) => fixed(lines, F).reasons.filter((r) => /ended FAIL|quieter than main/.test(r) && /second look/.test(r));
        for (const lines of [[FAIL2, L1, L2, L3, L3.replace('bbb2222..ccc3333', 'ccc3333..def5678')], [FAIL2, L2, L1], [FAIL2, L2], [FAIL2, FAIL2, L1], [FAIL2, 'Second look: FAIL', L1], [FAIL2.replace('FAIL', 'PASS'), L1], [L1]]) {
          expect(said(...lines).length).toBeGreaterThan(0);
          for (const r of said(...lines)) expect(r).not.toMatch(/look \d of/);
        }
      });
      it('a failed look beside a review that passed, or none, has nothing to answer', () => {
        const why = /no failed review of adversarial-reviewer stands for the next to answer/;
        holds([FAIL2.replace('FAIL', 'PASS'), L1, pass(L2)], why, F);
        holds([L1, pass(L2)], why, F);
      });
      it('the last look still has to be at the commit that merges, against main as it is', () => {
        holds([FAIL2, L1, pass(L2)], /it read def5678, and eee567800 is what merges/, { ...F, head: `eee5678${'0'.repeat(33)}` });
        holds([FAIL2, L1, pass(L2).replace('same: none', 'same: 1')], /main has changed lib\/oldRead\.ts since/, { ...F, mainSince: { fff9999: ['lib/oldRead.ts'] } });
      });
      it('and it is so on a landing no rule sends to its reviews', () => {
        const at = (...lines: string[]) => selfMerge(input({ files: ['docs/git-first-aid.md'], body: body(...lines), afterReview: { abc1234: ['docs/git-first-aid.md'], def5678: [] }, fixes: FIXES, back: BACK, head: HEAD, mainSince: { fff9999: [] } }));
        expect(at(FAIL2, L1, pass(L2))).toEqual(expect.objectContaining({ verdict: 'open', lifted: [] }));
        expect(at(FAIL2, L1, L2).verdict).toBe('held');
        expect(at(FAIL2, pass(L2)).reasons).toEqual([expect.stringMatching(/its fix starts at aaa1111/)]);
      });
    });
    it('it stands in for a last pass only: a full pass left comes first', () => {
      holds([PASS1.replace('0dd1234', 'abc1234'), LOOK], /has a full pass left \(pass 1 of 2\)/);
      holds([FAIL2.replace('2 of 2', '1 of 1'), LOOK], /has a full pass left \(pass 1 of 1\)/);
      holds([FAIL2.replace('2 of 2', '2 of 3').replace(/adversarial/, 'code'), LOOK.replace('adversarial', 'code')], /has a full pass left \(pass 2 of 3\)/);
    });
    it('it is never a third pass, and opens none', () => {
      holds([FAIL2, 'Review: adversarial-reviewer · FAIL · at abc1234 · pass 3 of 3', LOOK], /past the two pass cap/);
      holds([FAIL2.replace('2 of 2', '3 of 3'), LOOK], /past the two pass cap/);
    });
    it('the fix it read starts where the failed pass stopped', () => {
      holds([FAIL2, LOOK.replace('abc1234', 'bbb1234')], /its fix starts at bbb1234, and the failed pass read abc1234/, { fixes: { 'bbb1234..def5678': files } });
      holds([FAIL2, FAIL2.replace('abc1234', 'aaa1234'), LOOK], /has two lines for pass 2/);
    });
    it('a fix not read, not placed or empty is none', () => {
      holds([FAIL2, LOOK], /its fix was not read/, { fixes: undefined });
      holds([FAIL2, LOOK], /its fix runs backwards/, { fixes: { 'abc1234..def5678': 'runs backwards' } });
      // Nor one that changed no product file: the FAIL was about the product (adversarial pass 1).
      for (const f of [[], ['lib/visitBooking.test.ts'], ['docs/sessions/x.md'], ['docs/sessions/x.md', 'lib/visitBooking.test.ts']]) {
        holds([FAIL2, LOOK], /changes no file of this PR but tests and session records/, { fixes: { 'abc1234..def5678': f } });
      }
      expect(fixed([FAIL2, LOOK], { fixes: { 'abc1234..def5678': ['lib/visitBooking.test.ts', files[0]] } }).verdict).toBe('open');
      holds([FAIL2, LOOK], /the failed pass's commit abc1234 was not read/, { afterReview: { def5678: [] } });
      holds([FAIL2, LOOK], /the failed pass's commit abc1234 is not a commit/, { afterReview: { abc1234: 'is not a commit this clone holds', def5678: [] } });
    });
    it('a look that failed is the PM\'s on a landing no rule sends to its reviews too', () => {
      const open = (...lines: string[]) => selfMerge(input({ files: ['docs/git-first-aid.md', 'lib/fabFootprint.ts'], body: body(...lines) }));
      const placed = (after: string[], ...lines: string[]) => selfMerge(input({ files: ['docs/git-first-aid.md'], body: body(...lines), afterReview: { abc1234: ['docs/git-first-aid.md'], def5678: after }, fixes: { 'abc1234..def5678': ['docs/git-first-aid.md'] }, head: after.length ? 'eee5678' : HEAD, mainSince: { fff9999: [] } }));
      expect(placed([], FAIL2, LOOK)).toEqual(expect.objectContaining({ verdict: 'open', lifted: [] }));
      // Pushed after the look, or a look with nothing to answer (adversarial pass 2).
      expect(placed(['docs/git-first-aid.md'], FAIL2, LOOK).reasons).toEqual([expect.stringMatching(/it read def5678, and eee5678 is what merges/)]);
      expect(placed([], LOOK).reasons).toEqual([expect.stringMatching(/no `Review:` line of adversarial-reviewer/)]);
      expect(placed([], FAIL2.replace('FAIL', 'PASS'), LOOK).verdict).toBe('open');
      expect(open().verdict).toBe('open');
      const hidden = FAIL2.replace(/adversarial/, 'code').replace('· pass 2 of 2', '· pass 2 of 2 (one break)');
      expect(placed(['docs/git-first-aid.md'], 'Review: code-reviewer · PASS · at abc1234 · pass 1 of 2', hidden, LOOK.replace('adversarial', 'code')).reasons).toEqual([expect.stringMatching(/a `Review:` line the gate cannot read/)]);
      for (const l of [LOOK.replace('PASS', 'FAIL'), LOOK.replace('quieter: none', 'quieter: 2'), 'Second look: PASS']) expect(open(l).verdict).toBe('held');
      expect(open(LOOK, LOOK).verdict).toBe('held');
    });
    it('nothing but tests moved after it', () => {
      const at = (after?: string[] | string) => ({ afterReview: { abc1234: files, ...(after === undefined ? {} : { def5678: after }) } });
      // The commit is exact: a later one holds even when all that moved is a test, or nothing (a merge of main).
      for (const f of [[], ['lib/visitBooking.test.ts'], ['lib/visitBooking.ts']]) holds([FAIL2, LOOK], /it read def5678, and eee567800 is what merges/, { ...at(f), head: `eee5678${'0'.repeat(33)}` });
      holds([FAIL2, LOOK], /the commit that merges was not read/, { head: undefined });
      holds([FAIL2, LOOK], /last commit def5678 was not read/, at());
      holds([FAIL2, LOOK], /last commit def5678 is not on this branch/, at('is not on this branch'));
    });
    it('it answers for the one agent it names, and no other', () => {
      const both = { plan: `${plan} \`rls-privacy-reviewer\` too.` };
      const RLS = 'Review: rls-privacy-reviewer · FAIL · at abc1234 · pass 2 of 2';
      holds([FAIL2, RLS, LOOK], /^rule 10: review rls-privacy-reviewer ended FAIL \(pass 2 of 2\)$/, both);
      holds([FAIL2, RLS.replace('FAIL', 'PASS'), LOOK], /rls-privacy-reviewer read abc1234, and .* changed after it/, both);
      expect(fixed([FAIL2, RLS.replace('FAIL', 'PASS').replace('abc1234', 'def5678'), LOOK], both).verdict).toBe('open');
      holds([FAIL2, LOOK.replace('adversarial-reviewer', 'code-reviewer')], /^rule 10: review adversarial-reviewer ended FAIL \(pass 2 of 2\)$/);
      holds([LOOK], /has no `Review:` line/);
    });
    it('it opens nothing the reviews never did', () => {
      for (const f of ['scripts/steward/selfMerge.ts', 'supabase/migrations/150_x.sql', 'CLAUDE.md']) {
        expect(fixed([FAIL2, LOOK], { files: [...files, f], plan: `${plan}\nAlso \`${f}\`.` }).reasons).toHaveLength(1);
      }
      holds([FAIL2, LOOK], /^rule 11: outside the plan's files: lib\/other\.ts/, { files: [...files, 'lib/other.ts'] });
      holds([FAIL2, LOOK], /1\.2\.0 checkpoint/, { deploys: ['generate-signal'], release: SHIPPED });
    });
    it.each([
      `- ${LOOK}`, `**Second look:** adversarial-reviewer · PASS`, `**Second look**: FAIL`, '_Second look_ : FAIL', 'second-look: FAIL', `Third pass. ${LOOK}`, `${LOOK} (bar one)`,
      'Second look (adversarial-reviewer): FAIL', 'Second look at the fix: FAIL · harm left: 1', 'Second look 1: fail', 'Second look by adversarial-reviewer: FAIL', 'Second look — FAIL · harm left: 2', '2nd look: FAIL', '| Second look | FAIL |', '## Second look\nFAIL', '| Review | Second look |\n| x | FAIL |', '**Second** look: FAIL', '`2nd` `look` FAIL',
      '**Second look**\n\nFAIL · harm left: 2', '- Second look\n  - FAIL', '> ## Second look\n> FAIL', 'Second look\n---\nFAIL', '<h2>Second look</h2>\nFAIL', 'Review | Second look\n--- | ---\nx | FAIL', '<b>Second</b> look: FAIL', '~~Second~~ look: FAIL', 'Second&nbsp;look: FAIL', 'The second look found 2 things left', 'A second look at the fix found nothing.', 'The second look FAILED', 'second look, harm left 2',
      'Second look: adversarial-reviewer · PASS · fix abc1234..def5678 · harm left: none', LOOK.replace(' · main fff9999', ''), LOOK.replace(' · quieter: none', ''), `The second\nlook: FAIL`, `> The second\n> look ended FAIL`, `Second\u200b look: FAIL`, LOOK.replace(' · louder: none', ''), LOOK.replace(' · same: none', ''), LOOK.replace('quieter: none', 'quieter: 0'), LOOK.replace('louder: none', 'louder: some'), LOOK.replace('same: none', 'same: 0'), LOOK.replace('PASS', 'BROKEN'), LOOK.replace('..', '...'), LOOK.replace('fix abc1234..', 'at '), LOOK.replace('adversarial-reviewer', 'the vet'), LOOK.replace('Second look', 'SECOND LOOK'),
    ])('%s does not parse, so it holds', (l) => holds([FAIL2, l], /a `Second look:` line the gate cannot read/));
    it('a file named for it is no look, and trailing space or a CR is none of its business', () => {
      expect(lookLines('The record is `docs/sessions/2026-12-28-second-look.md`. We looked at the second one. In seconds, look.')).toEqual({ lines: [], bad: [] });
      expect(lookLines(`${LOOK} \r\n`)).toEqual({ lines: [{ review: 'adversarial-reviewer', verdict: 'PASS', from: 'abc1234', to: 'def5678', main: 'fff9999', quieter: 0, louder: 0, same: 0 }], bad: [] });
    });
  });

  describe('rule 11: the files the plan named', () => {
    it('a product file the plan does not name holds; a non-product one does not', () => {
      const r = selfMerge(reviewed({ files: [...files, 'lib/session.ts'] }));
      expect(r.reasons).toEqual(["rule 11: outside the plan's files: lib/session.ts"]);
      expect(selfMerge(reviewed({ files: [...files, 'docs/git-first-aid.md', 'docs/sessions/x.md'] })).verdict).toBe('open');
    });
    // Adversarial pass 2: a file the plan says it leaves alone is not named by saying so.
    it.each([
      ['This row does not touch `lib/signal/engine.ts`.'],
      ['No changes to `lib/signal/engine.ts`.'],
      ['`lib/signal/engine.ts` must not change.'],
      ['The card, which reads `lib/signal/engine.ts`, is unchanged.'],
    ])('a file named only to say it is left alone holds: %s', (sentence) => {
      const r = selfMerge(reviewed({ files: [...files, 'lib/signal/engine.ts'], plan: `${plan}\n${sentence}` }));
      expect(r.reasons).toEqual(["rule 11: outside the plan's files: lib/signal/engine.ts"]);
    });
    it('a path nothing places needs its reviews and its plan (assets/, a bundled JSON)', () => {
      expect(selfMerge(input({ files: ['assets/escalationThresholds.json'] })).verdict).toBe('held');
      expect(selfMerge(reviewed({ files: [...files, 'assets/x.ts'] })).reasons).toEqual(["rule 11: outside the plan's files: assets/x.ts"]);
      expect(fileHold('testUtils/render.tsx')).not.toBeNull();
    });
    // Adversarial pass 1: a lifted file outside the product folders slipped past rule 11.
    it.each([['index.ts'], ['app.json'], ['plugins/withX.js'], ['src/engine.ts']])('%s outside the plan holds when a lifted rule placed it', (f) => {
      const r = selfMerge(reviewed({ files: [...files, f] }));
      expect(r.reasons).toEqual([`rule 11: outside the plan's files: ${f}`]);
    });
    it('Along the way and a co-located test count as named when the reviews are at the head', () => {
      const along = `${body(PASS2)}\n## Along the way\n\n- \`lib/rundown.ts\`: a stale label fixed.\n\n## Manual test steps\n\n1. \`lib/other.ts\`\n`;
      expect(alongTheWay(along)).toMatch(/lib\/rundown\.ts/);
      expect(alongTheWay(along)).not.toMatch(/lib\/other\.ts/);
      expect(selfMerge(reviewed({ files: [...files, 'lib/rundown.ts', 'lib/visitBooking.test.ts'], body: along })).verdict).toBe('open');
      // A file under another heading is not Along the way.
      expect(selfMerge(reviewed({ files: [...files, 'lib/other.ts'], body: along })).reasons).toEqual(["rule 11: outside the plan's files: lib/other.ts"]);
      // A test beside no named file is not co-located.
      expect(selfMerge(reviewed({ files: [...files, 'lib/vet/visitBooking.test.ts'] })).reasons).toEqual(["rule 11: outside the plan's files: lib/vet/visitBooking.test.ts"]);
    });
    it('neither counts when a review is not PASS at the head (A20)', () => {
      const along = `${body(PASS2)}\n## Along the way\n\n- \`lib/rundown.ts\`\n`;
      const r = selfMerge(reviewed({ files: [...files, 'lib/rundown.ts', 'lib/visitBooking.test.ts'], body: along, afterReview: { abc1234: ['lib/visitBooking.ts'] } }));
      expect(r.reasons).toContainEqual("rule 11: outside the plan's files: lib/rundown.ts, lib/visitBooking.test.ts");
    });
  });
});
