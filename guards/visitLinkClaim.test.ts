import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

// CUL-3053: a course or trial's `vet_visit_id` is a clinical claim (the vet report prints
// it under its visit as "Started: …"), and D3 (`lib/visitClaim.ts`) decides when a visit
// may make it. Attach and Move ran the rule; the two START writers wrote the link in their
// own INSERT after checking only that the visit was the pet's, so a course started from the
// Sep 16 visit with a Dec 1 start was printed under Sep 16 though Nov 14 sat between.
//
// The rule this guard holds: every INSERT into `medications` or `diet_trials` that names
// `vet_visit_id`, anywhere in app source, sits in a function that runs
// `claimNewRecordLink(` BEFORE the INSERT. A new start writer (PR-16's visit mode on the
// form is the next one) cannot land the link without the claim.
//
// MIRRORS is an EXEMPTION, named per function (C-32): hydration copies the server's row
// into the local mirror and makes no claim of its own; the device that wrote that row ran
// the claim. Nothing else belongs in it.

const ROOT = join(__dirname, '..');
const SCANNED = ['app', 'components', 'hooks', 'lib', 'store'];
const MIRRORS = new Set(['lib/sync.ts#hydrateMedications', 'lib/sync.ts#hydrateDietTrials']);
const INSERT = /`[^`]*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+(medications|diet_trials)\b[^`]*`/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'node_modules' && name !== '__mocks__') out.push(...sourceFiles(p));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

interface Site {
  file: string;
  fn: string;
  table: string;
  /** The source from the enclosing top-level function's start to the INSERT. */
  before: string;
}

function linkInserts(): Site[] {
  const sites: Site[] = [];
  for (const dir of SCANNED) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(INSERT)) {
        if (!/\bvet_visit_id\b/.test(m[0])) continue;
        const at = m.index ?? 0;
        // The enclosing top-level function: the last column-0 `function` or
        // `export … function` declaration above the statement.
        const head = src.slice(0, at);
        const starts = [...head.matchAll(/^(?:export\s+)?(?:async\s+)?function\s/gm)];
        const from = starts.length ? starts[starts.length - 1].index ?? 0 : 0;
        const before = src.slice(from, at);
        const fn = /function\s+(\w+)/.exec(before)?.[1] ?? '';
        sites.push({ file: relative(ROOT, file), fn, table: m[1], before });
      }
    }
  }
  return sites;
}

describe('a new course or trial names a visit only through the D3 claim (CUL-3053)', () => {
  const all = linkInserts();
  const sites = all.filter((s) => !MIRRORS.has(`${s.file}#${s.fn}`));

  it('finds both start writers (non-vacuity)', () => {
    expect(sites.map((s) => `${s.file}#${s.fn}`).sort()).toEqual([
      'lib/dietTrialSetup.ts#startDietTrial',
      'lib/medicationSetup.ts#startRegimen',
    ]);
  });

  it('every exempt mirror still exists, so the exemption cannot outlive its function', () => {
    expect(all.filter((s) => MIRRORS.has(`${s.file}#${s.fn}`)).map((s) => `${s.file}#${s.fn}`).sort())
      .toEqual([...MIRRORS].sort());
  });

  it.each(sites.map((s) => [`${s.file} (${s.table})`, s] as const))(
    '%s runs claimNewRecordLink before its INSERT',
    (_label, site) => {
      // Comments stripped first, so a mention in prose is not a call.
      const code = site.before.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code).toMatch(/\bclaimNewRecordLink\(/);
    },
  );
});
