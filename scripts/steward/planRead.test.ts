// CUL-3284: the plan reader sees the native files a plan names. Every case runs the call the
// merge gate makes (selfMerge.ts rule 11: `outsidePlan(files, plan, 'gate', true)`), so a case
// here is the gate's own reading. Proven by mutation in selfMerge-mutants.ts.

import { outsidePlan, planFiles } from './planRead.ts';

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
