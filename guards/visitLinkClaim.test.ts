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

// CUL-3055: the same claim on the UPDATE side. *Keep* on How did it go? linked a running
// course or trial with a first-wins UPDATE that checked only the pet, so a Sep 16 visit
// logged in December tied in a course begun Dec 1 although Nov 14 sat between. The rule:
// every UPDATE that sets a course's or trial's `vet_visit_id` to a VALUE (taking one off,
// `= NULL`, claims nothing) sits in a function that runs `visitClaim(` before it.
//
// UPDATE_EXEMPT is an EXEMPTION, named per function with its reason (C-32):
//   - the hydration mirrors copy the server's link and make no claim of their own;
//   - `undoTakeOff` restores the link the record held seconds ago, deliberately not
//     re-judged (its header says why: *Undo* that refused would lie);
//   - `writeLink` is the shared compare-and-set; it makes no decision, so every call that
//     hands it a visit is held to the rule below instead.
// A templated table (`UPDATE ${…}`) is scanned too: the link writers are written that way.

const UPDATE_EXEMPT = new Set([
  'lib/sync.ts#hydrateMedications',
  'lib/sync.ts#hydrateDietTrials',
  'lib/vetVisits.ts#undoTakeOff',
  'lib/vetVisits.ts#writeLink',
]);
// Found in the code with comments blanked, whatever quote holds it, `UPDATE OR <conflict>`
// included (the review's dodges); the SET clause is read up to its WHERE or closing quote.
const UPDATE = /\bUPDATE\s+(?:OR\s+\w+\s+)?(medications|diet_trials|\$\{[^}]+\})\s+SET\b([^`'"]*?)(?=\bWHERE\b|[`'"]|$)/g;
// A value, not NULL: `vet_visit_id = ?`, `= COALESCE(vet_visit_id, ?)`, `= 'x'`, …
const SETS_VALUE = /\bvet_visit_id\s*=\s*(?!NULL\b)[^,\s]/i;

function enclosing(src: string, at: number): { fn: string; before: string } {
  const head = src.slice(0, at);
  // A top-level function or a top-level `const name = (async) (…) =>` / `function`: an arrow
  // writer is its own scope, never credited to the function declared above it.
  const starts = [
    ...head.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|\w+\s*=>)/gm),
  ];
  const last = starts[starts.length - 1];
  const from = last ? last.index ?? 0 : 0;
  return { fn: last ? last[1] ?? last[2] ?? '' : '', before: src.slice(from, at) };
}

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

function linkUpdates(): Site[] {
  const sites: Site[] = [];
  for (const dir of SCANNED) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      // Comments blanked with their length kept, so positions still index the source.
      const src = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:])\/\/.*$/gm, (c, pre: string) => pre + ' '.repeat(c.length - pre.length));
      for (const m of src.matchAll(UPDATE)) {
        // Only the SET clause: a `WHERE vet_visit_id = ?` is a compare, not a write.
        if (!SETS_VALUE.test(m[2])) continue;
        const { fn, before } = enclosing(src, m.index ?? 0);
        sites.push({ file: relative(ROOT, file), fn, table: m[1], before });
      }
    }
  }
  return sites;
}

describe('a course or trial is linked to a visit by UPDATE only through the D3 claim (CUL-3055)', () => {
  const all = linkUpdates();
  const sites = all.filter((s) => !UPDATE_EXEMPT.has(`${s.file}#${s.fn}`));

  it('finds every exempt writer, so an exemption cannot outlive its function (non-vacuity)', () => {
    expect([...new Set(all.filter((s) => UPDATE_EXEMPT.has(`${s.file}#${s.fn}`)).map((s) => `${s.file}#${s.fn}`))].sort())
      .toEqual([...UPDATE_EXEMPT].sort());
  });

  // Empty today (every value write goes through `writeLink`); a new writer lands here and
  // must run the rule, or it is named above with its reason.
  it('every other UPDATE that links runs visitClaim before it', () => {
    const offenders = sites
      .filter((s) => !/\bvisitClaim\(/.test(stripComments(s.before)))
      .map((s) => `${s.file}#${s.fn} (${s.table})`);
    expect(offenders).toEqual([]);
  });

  // The helper's callers. `writeLink(kind, id, to, expected, now)`: a `to` of `null` takes a
  // link off and claims nothing; any other `to` is a link and needs the rule first.
  const src = readFileSync(join(ROOT, 'lib/vetVisits.ts'), 'utf8');
  const calls = [...src.matchAll(/(?<!function\s)\bwriteLink\(\s*[^,]+,\s*[^,]+,\s*([^,]+),/g)]
    .filter((m) => m[1].trim() !== 'null')
    .map((m) => enclosing(src, m.index ?? 0));

  it('finds the writeLink callers that hand it a visit (non-vacuity)', () => {
    expect(calls.map((c) => c.fn).sort()).toEqual(['attachToVisit', 'linkFirstIfClaimed', 'moveToVisit']);
  });

  it.each(calls.map((c) => [c.fn, c] as const))('%s runs visitClaim before writeLink', (_fn, call) => {
    expect(stripComments(call.before)).toMatch(/\bvisitClaim\(/);
  });
});
