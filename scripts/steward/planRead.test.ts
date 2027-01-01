// CUL-3284: the plan reader sees the native files a plan names. Every case runs the call the
// merge gate makes (selfMerge.ts rule 11: `outsidePlan(files, plan, 'gate', true)`), so a case
// here is the gate's own reading. Proven by mutation in selfMerge-mutants.ts.

import { outsidePlan, planFiles, unplacedReviews } from './planRead.ts';

// #1819's plan as posted on CUL-3215 (2026-12-19): its Files line word for word, its Approach cut
// to the first paragraph.
const PLAN_1819 = [
  'Plan (branch claude/links-switchcontrol-12190050, option (a) as ruled)',
  '',
  'Files. New: modules/switch-control/expo-module.config.json, modules/switch-control/package.json, modules/switch-control/index.ts, modules/switch-control/ios/SwitchControl.podspec, modules/switch-control/ios/SwitchControlModule.swift. Edited: components/ui/Snackbar.tsx, components/ui/Snackbar.test.tsx. No migration, no npm dependency, no app.json or config plugin change (local modules autolink from modules/, as clip-backup does). store/snackbarStore.ts untouched.',
  '',
  'Approach.',
  '',
  'Swift module SwitchControl, Apple only: AsyncFunction("isRunning") on the main queue returns UIAccessibility.isSwitchControlRunning; Events("onChange"), with a switchControlStatusDidChangeNotification observer added on start observing and removed on stop, sends { running }.',
  '',
  'Reviews. code-reviewer, pm-feature-review.',
].join('\n');

// The files #1819 merged with (git show --stat f78cf4b85).
const MERGED_1819 = [
  'components/ui/Snackbar.test.tsx',
  'components/ui/Snackbar.tsx',
  'modules/switch-control/expo-module.config.json',
  'modules/switch-control/index.ts',
  'modules/switch-control/ios/SwitchControl.podspec',
  'modules/switch-control/ios/SwitchControlModule.swift',
  'modules/switch-control/package.json',
];

const gate = (changed: string[], plan: string) => outsidePlan(changed, plan, 'gate', true);

describe('planRead: native module files (CUL-3284)', () => {
  it("reads both native files #1819's plan names in full, so nothing it merged is outside the plan", () => {
    expect(planFiles(PLAN_1819, true)).toEqual(expect.arrayContaining(['modules/switch-control/ios/SwitchControl.podspec', 'modules/switch-control/ios/SwitchControlModule.swift']));
    expect(gate(MERGED_1819, PLAN_1819)).toEqual([]);
  });

  it('still reports a .swift file the plan does not name, beside the ones it does', () => {
    const extra = 'modules/switch-control/ios/SwitchControlObserver.swift';
    expect(gate([...MERGED_1819, extra], PLAN_1819)).toEqual([extra]);
  });

  it('reads every native and plugin extension, and only the path named', () => {
    const plan = 'Files: modules/a/ios/A.m, modules/a/ios/A.h, modules/a/android/A.kt, modules/a/android/build.gradle, plugins/withA/Info.plist.';
    const named = ['modules/a/ios/A.m', 'modules/a/ios/A.h', 'modules/a/android/A.kt', 'modules/a/android/build.gradle', 'plugins/withA/Info.plist'];
    expect(gate(named, plan)).toEqual([]);
    // A path under modules/ is from the root: it never names a same-named file elsewhere.
    expect(gate(['other/modules/a/ios/A.m', 'other/plugins/withA/Info.plist'], plan)).toEqual(['other/modules/a/ios/A.m', 'other/plugins/withA/Info.plist']);
  });

  it("counts a test beside a named modules/ file as that file's co-located test", () => {
    expect(gate(['modules/switch-control/index.ts', 'modules/switch-control/index.test.ts'], PLAN_1819)).toEqual([]);
    expect(gate(['modules/switch-control/ios/index.test.ts'], PLAN_1819)).toEqual(['modules/switch-control/ios/index.test.ts']);
  });
});

// CUL-3367: the gate leaves out a sentence that says a file is read or left alone. A path's own
// name says neither, and #1857's plan listed `scripts/report-preview/reads.ts` among its files.
describe("planRead: a path whose name holds a left-alone word", () => {
  it('is named like any other, and never hides the files beside it', () => {
    const list = '**Files.**\n* `lib/weight.ts`\n* `scripts/report-preview/reads.ts`';
    expect(gate(['lib/weight.ts', 'scripts/report-preview/reads.ts'], list)).toEqual([]);
    const line = '**Files.** `lib/weight.ts`, `scripts/report-preview/reads.ts`, `app/settings/ai-reading.tsx`';
    expect(gate(['lib/weight.ts', 'scripts/report-preview/reads.ts', 'app/settings/ai-reading.tsx'], line)).toEqual([]);
  });

  it('is still left out by the words around it', () => {
    for (const s of ['`scripts/report-preview/reads.ts` is not touched.', 'Nothing changes in `lib/weight.ts`, which reads `scripts/report-preview/reads.ts`.', 'Leaves `scripts/report-preview/reads.ts` alone.', 'No edit: scripts/report-preview/reads.ts(unchanged)'])
      expect(gate(['scripts/report-preview/reads.ts'], s)).toEqual(['scripts/report-preview/reads.ts']);
  });
});

// CUL-3367: #1862 waited for the PM over its second plan's title, "**Plan, revised after review**".
describe('planRead: a title that says when the plan was written', () => {
  it.each([
    '**Plan, revised after review** (CUL-3380, branch `claude/x`). It replaces the plan above.',
    '## Plan (updated after both reviews)',
    '**Revised plan, amended after the review**',
    '**Plan (revised after review round 1)**',
    '**Amended plan after review**',
    '**Second plan, revised after its review.**',
    '## Plan updated after review',
    '**Plan, revised after review (one PR)**',
  ])('asks for no review: %s', (title) => {
    expect(unplacedReviews(`${title}\n**Files.** \`lib/weight.ts\``)).toEqual([]);
  });

  // The rest of the title is read, and so is every other line. A plan written on one line says
  // what it asks for on the line its title opens, and a test or rollback plan is a part of one.
  it.each([
    '**Plan: merge after the review**',
    '**Plan, revised after review; the clinical audit signs off**',
    '**Plan: revised after review by the vet, before the merge**',
    '**Plan.** The copy is updated after the review.',
    '**Plan** (one PR, branch `claude/x`). Files: `lib/weight.ts`. The words of the warning are revised after review by the vet, before the merge.',
    '**Plan, revised after review.** The words are updated after review too.',
    '**Files.** Step 3 is updated after review.',
    '**Test plan, revised after review**',
    '**Rollback plan: updated after review**',
    'The plan is revised after review.',
  ])('still holds: %s', (line) => {
    expect(unplacedReviews(`**Plan** (CUL-3380)\n${line}`)).toHaveLength(1);
  });
});

// CUL-3367: 5 of 76 real plans held on the address of a link, which asks for nothing.
describe('planRead: the word review inside a file name or an address', () => {
  it.each(['**Files.** `docs/app-review-notes.md`, `lib/weight.ts`', 'It follows [the pull request](https://example.invalid/app/review/12).', 'It follows [the pull request](/app/review/12).', 'It follows https://example.invalid/app/review/12'])('asks for no review: %s', (line) => {
    expect(unplacedReviews(`**Plan** (CUL-3380)\n${line}`)).toEqual([]);
  });

  it.each(['It waits for [the clinical review](https://example.invalid/app/12).', 'It waits for [the clinical review](docs/app-notes.md).', 'Needs a [review](../app-notes.md) first.', 'The review of `docs/app-notes.md` comes first.', 'See https://example.invalid/app/12 and wait for the review.'])('still holds on the words around it: %s', (line) => {
    expect(unplacedReviews(`**Plan** (CUL-3380)\n${line}`)).toHaveLength(1);
  });
});

// CUL-3708: #1949 held on a note that said nobody new was asked for.
describe('planRead: a later note that the reviewers did not change', () => {
  const FILES = '**Files.** `lib/weight.ts`';
  const FIRST = `**Plan** (CUL-3380)\n\n${FILES}\n\n**Reviews.** \`adversarial-reviewer\`, \`code-reviewer\`\n\n**Approach.** One helper.`;
  const SAID = 'The reviewers did not change.';
  const noted = (note: string, first = FIRST) => unplacedReviews(`${first}\n\n**Plan history.** One file was added.\n\n${note}`);
  it.each(['The approach and the reviewers did not change. No shipped file was added.', SAID, 'The files, the approach and the reviewers have not changed.', 'The scope, the tests, and the reviewers are unchanged.\n'])('asks for no review: %s', (note) => {
    expect(noted(note)).toEqual([]);
  });

  it.each([
    'The reviewers did not change until the end.',
    'The reviewers did not change, and Sam reads it too.',
    'The reviewers did not change: Sam reads it too.',
    `${SAID} Sam reads it too.`,
    'The reviewers did not change\nuntil Sam reads it.',
    `${SAID}\nUntil Sam reads it, nothing lands.`,
    `${SAID}\n\nThat was true until today: Sam reads it as well.`,
    `Not before this is true:\n${SAID}`,
    `Nothing lands until Sam agrees that\n${SAID}`,
    `What the last note said, now wrong:\n\n${SAID}`,
    `**What is no longer true.**\n\n${SAID}`,
    `Sam reads it first. ${SAID}`,
    'If Sam agrees, the reviewers did not change.',
    `* ${SAID}`,
    `> ${SAID}`,
    `\`\`\`\n\n${SAID}`,
    `~~~\n\n${SAID}`,
    `<!-- old\n\n${SAID}`,
    'The senior reviewers did not change.',
    'Sam and the reviewers did not change.',
    'The reviewers did change.',
    'The reviewer did not change.',
    'The reviews have not changed.',
  ])('still holds: %s', (note) => {
    expect(noted(note)).toHaveLength(1);
  });

  // The list it points at is the first plan's, and the gate has to have read it there.
  it.each([
    ['alone', `**Plan, amended.** One test file added.\n\n${FILES}`],
    ['alone, with a list of its own', `**Plan, amended.**\n\n${FILES}\n\n**Reviews.** \`code-reviewer\``],
    ['behind an earlier note with a list', `**Plan, amended.**\n\n${FILES}\n\n**Reviews.** \`code-reviewer\`\n\n**Plan history.** One file.`],
    ['in the plan itself', FIRST],
    ['behind a plan that names nobody', `**Plan** (CUL-3380)\n\n${FILES}\n\n**Plan history.** One file.`],
    ['behind one, with a list of its own', `**Plan** (CUL-3380)\n\n${FILES}\n\n**Plan, amended.**\n\n**Reviews.** \`code-reviewer\`\n\n${FILES}`],
  ])('holds %s', (_, before) => {
    expect(unplacedReviews(`${before}\n\n${SAID}`)).toHaveLength(1);
  });

  // No pattern here places a person, and the sentence was all that held such a plan. The first four
  // are lines from Record's plans.
  it.each([
    '**Plan, waiting on the PM.**',
    "It deploys generate-signal, so it is the PM's.",
    'The rules allow no further read of this, so the merge is the PM’s.',
    'It may wait for a typed word, so nothing merges yet.',
    ...['A human', 'A person', 'Somebody', 'Someone', 'The vet', 'A veterinarian', 'The clinic', 'A clinician', 'A doctor', 'Dr. Ito', 'Chen', 'A lawyer', 'An attorney', 'Counsel', 'The designer', 'An expert'].map((who) => `${who} reads the wording.`),
    'Two people read the wording.',
    'Nothing lands before the sign-off.',
    'Sam has to sign this off.',
    'It needs a signoff.',
    'It waits for approval.',
  ])('holds beside %s', (line) => {
    expect(noted(SAID, `${FIRST}\n\n${line}`)).toHaveLength(1);
  });
});

describe('planRead: a review written against a file name, or beside one the gate knows', () => {
  const plan = (line: string) => unplacedReviews(`**Plan** (CUL-3380)\n**Files.** \`lib/weight.ts\`\n${line}`);
  // The word went with the file's name, so the gate opened on a review it never saw.
  it.each(['The words wait for the clinical review(docs/clinical-notes.md) first.', '- clinical-reviewer.md, before the merge', 'Needs the vet-reviewer.md first.'])('is one it cannot place: %s', (line) => {
    expect(plan(line)).toHaveLength(1);
  });

  it.each([
    '**Reviews.** `code-reviewer`, and a clinical audit by the vet before the merge.',
    '**Reviews.** `code-reviewer`, then reviewed by the vet.',
    '**Reviews.** The `adversarial-reviewer`, and a red-team by the clinic.',
    '**Reviews.** `code-reviewer`, with a second look by Dr. Chen.',
    '**Reviews.** The code review, a review by the vet and the `code-reviewer`.',
    'After the cold read, an audit of the words.',
    '**Reviews.** `code-reviewer`, and a clinical review before the merge.',
    '**Reviews.** `code-reviewer` and `clinical-reviewer`.',
    '**Reviews.** `code-reviewer`, security-reviewer.',
    '**Reviews.** `code-reviewer`; the vet reviews the wording.',
    '**Reviews.** `code-reviewer`, and a second look at the copy.',
    '**Reviews.** `code-reviewer`, and a second look before the merge.',
    '**Reviews.** `code-reviewer`, an adversarial review and a vet read before it ships.',
    '**Reviews.** `code-reviewer`; a clinical review by the vet (`adversarial-reviewer`).',
    '**Reviews.** `code-reviewer`; a clinical review (`adversarial-reviewer` first).',
    '**Reviews.** The clinical review (`adversarial-reviewer`) by the vet.',
    '**Reviews.** `code-reviewer`, then reviewed by the vet and the `code-reviewer`.',
  ])('one known review does not hide another: %s', (line) => {
    expect(plan(line)).toHaveLength(1);
  });

  it.each([
    '**Reviews.** The diff is reviewed by the `code-reviewer`, once.',
    '**Reviews.** Reviewed by a fresh `code-reviewer` and by the `adversarial-reviewer`.',
    '**Reviews.** The RLS review by the `rls-privacy-reviewer`, at the head.',
    '**Reviews.** A PM feature review by `pm-feature-review`.',
    '**Reviews.** `adversarial-reviewer`, and a second look by the `adversarial-reviewer` if it finds one.',
    '**Reviews.** The `rls-privacy-reviewer` audits the Storage path.',
    '**Reviews.** `code-reviewer` on `scripts/audit/cli.ts` and `docs/red-team-notes.md`.',
    '**Reviews.** An audit by the **rls-privacy-reviewer**.',
    'Reviewed by: `code-reviewer`.',
    '**Reviewed by:** `code-reviewer`, `rls-privacy-reviewer`.',
    '**Reviews.** Reviewed by an isolated, un-anchored `code-reviewer`.',
    "**Reviews.** Reviewed by the team's `code-reviewer` before the merge.",
    '**Reviews.** `rls-privacy-reviewer` (an access-control red-team), `code-reviewer`.',
    '**Reviews.** `code-reviewer`. Clinical review is mandatory (`adversarial-reviewer`).',
    '**Reviews.** Clinical review (`adversarial-reviewer`), two passes; `code-reviewer`.',
    '**Reviews.** `code-reviewer`, on the words a vet reads first.',
    '**Reviews.** `code-reviewer`; the audit trail stays as it is.',
    '**Reviews.** `code-reviewer`, since the find came from the codebase audit.',
  ])('and one that is its own is no other: %s', (line) => {
    expect(plan(line)).toEqual([]);
  });
});
