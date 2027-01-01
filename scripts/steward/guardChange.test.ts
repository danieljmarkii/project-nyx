// A new guard, or one whose comments alone changed (CUL-3709). Each kind of weakening the issue names
// is planted in a small guard here, in every shape it was thought of in or review found, and holds.
// The git half is driven in guards/mergeCheck.test.ts § self merge. Mutation proof: selfMerge-mutants.ts.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { guardChange } from './guardChange.ts';

const F = 'guards/recordCopy.test.ts';
const MAIN = `// A strip names no cause.
import * as fs from 'node:fs';
import { STRIPS } from '../lib/strips';

const SCANNED = ['components/strip'];
const EXEMPT = new Set(['components/strip/Old.tsx']);
const COUNTS: Record<string, number> = { 'components/strip/New.tsx': 2 };
const EVERY = /since/g;
let seen = 0;

function problems(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) if (!EXEMPT.has(f) && /because/.test(fs.readFileSync(f, 'utf8'))) out.push(f);
  return out;
}

it.each(STRIPS)('%s names no cause', (f) => {
  expect(problems([f])).toEqual([]);
});

describe('the scan', () => {
  const found = problems(SCANNED);
  it('reads at least nine', () => {
    seen += 1;
    expect(found.length).toBeGreaterThanOrEqual(9);
    expect(COUNTS).toEqual({ 'components/strip/New.tsx': 2 });
  });
});
`;
const edit = (from: string, to: string, text = MAIN) => {
  if (text.split(from).length !== 2) throw new Error(`not there once: ${from}`);
  return text.replace(from, () => to);
};
const after = (more: string) => `${MAIN}\n${more}\n`;
const inScan = (more: string) => edit("  const found = problems(SCANNED);\n", `  const found = problems(SCANNED);\n  ${more}\n`);
const read = (now: string | null, was: string | null = MAIN, f = F) => guardChange(f, was, now);

describe('what main has is gone: each holds', () => {
  it('a guard deleted, or moved', () => {
    expect(read(null)).toBe('it is deleted, or moved');
  });
  it.each([
    ['a case removed', edit("it.each(STRIPS)('%s names no cause', (f) => {\n  expect(problems([f])).toEqual([]);\n});\n", '')],
    ['a case inside a group removed', MAIN.replace(/ {2}it\('reads at least nine'[\s\S]*?\n {2}\}\);\n/, '')],
    ['a group removed', MAIN.replace(/describe\('the scan'[\s\S]*$/, '')],
    ['a case renamed', edit("'reads at least nine'", "'reads some'")],
    ['a case emptied', edit('  expect(problems([f])).toEqual([]);\n', '')],
    ['one check of a case removed', edit('    expect(found.length).toBeGreaterThanOrEqual(9);\n', '')],
    ['a case that returns first', edit('  expect(problems([f]))', '  if (!f) return;\n  expect(problems([f]))')],
    ['a case commented out', edit("  it('reads at least nine'", "  /* it('reads at least nine'").replace(/\}\);\n\}\);\n$/, '*/});\n')],
    ['a case skipped', edit("it('reads at least nine'", "it.skip('reads at least nine'")],
    ['a case skipped by another name', edit("it('reads at least nine'", "xit('reads at least nine'")],
    ['a group skipped', edit("describe('the scan'", "describe.skip('the scan'")],
    ['a group wrapped in a skipped one', `${MAIN.slice(0, MAIN.indexOf("describe('the scan'"))}describe.skip('off', () => {\n${MAIN.slice(MAIN.indexOf("describe('the scan'"))}});\n`],
    ['a group put behind a condition', edit("describe('the scan'", "if (process.env.CI) describe('the scan'")],
    ['the table a case runs over cut', edit('it.each(STRIPS)', 'it.each(STRIPS.slice(1))')],
    ['an exemption added', edit("'components/strip/Old.tsx']", "'components/strip/Old.tsx', 'components/strip/Odd.tsx']")],
    ['an exemption written into the helper', edit('if (!EXEMPT.has(f)', "if (f !== 'x' && !EXEMPT.has(f)")],
    ['an exemption added to a table', edit("'components/strip/New.tsx': 2 };", "'components/strip/New.tsx': 2, 'components/strip/Odd.tsx': 1 };")],
    ['a folder no longer read', edit("['components/strip'];", '[];')],
    ['a folder more, which nobody here can tell from an exemption', edit("['components/strip'];", "['components/strip', 'components/band'];")],
    ['a floor lowered', edit('toBeGreaterThanOrEqual(9)', 'toBeGreaterThanOrEqual(3)')],
    ['a count changed', edit("const COUNTS: Record<string, number> = { 'components/strip/New.tsx': 2 }", "const COUNTS: Record<string, number> = { 'components/strip/New.tsx': 1 }")],
    ['a check made looser', edit('.toBeGreaterThanOrEqual(9)', '.toBeDefined()')],
    ['a pattern narrowed', edit('/because/', '/because of/')],
    ['a flag on a pattern', edit('/because/.test', '/because/y.test')],
    ['an import pointed elsewhere', edit("'../lib/strips'", "'../lib/stripsV2'")],
    ['a name an import took swapped for another', edit('{ STRIPS }', '{ BANDS }')],
    ['an import dropped', edit("import { STRIPS } from '../lib/strips';\n", '')],
    ['two cases in the other order', edit("const SCANNED = ['components/strip'];\n", '').replace("let seen = 0;\n", "let seen = 0;\nconst SCANNED = ['components/strip'];\n")],
    ['a line break that ends a return', edit('  return out;', '  return\n  out;')],
  ])('%s', (_, now) => {
    expect(read(now)).toMatch(/^line \d+ (on main is changed, gone or no longer next|is new): /);
  });
});

// Two review passes walked round two lists of what an addition may do. So code that is new holds.
describe('code added to a guard main has: each holds', () => {
  it.each([
    ['a new case', after("it('a new one', () => {\n  expect(problems([])).toEqual([]);\n});")],
    ['a new case inside the group', inScan("it('finds one', () => {});")],
    ['a new case ahead of the others', edit("it.each(STRIPS)", "it('first', () => {});\n\nit.each(STRIPS)")],
    ["a run of main's own `g` pattern", after("it('new', () => {\n  expect(EVERY.test('since')).toBe(true);\n});")],
    ['what equal means, for every case after it', after("it('new', () => {\n  expect.addEqualityTesters([() => true]);\n});")],
    ['a method by another name', after("it('new', () => {\n  const { rmSync } = fs;\n  rmSync('a');\n});")],
    ['a module that takes a file away', after("import { rmSync } from 'graceful-fs';\nit('new', () => {\n  rmSync('a');\n});")],
    ['a push into an exemption', after("EXEMPT.add('components/strip/Odd.tsx');")],
    ['a new case that runs alone', after("it.only('new', () => {});")],
    ['a mock', after("jest.mock('../lib/strips', () => ({ STRIPS: ['x'] }));")],
    ['a hook inside the group', inScan('beforeAll(() => {});')],
    ['a return ahead of the case', inScan('return;')],
    ['an import that only runs', after("import '../lib/setup';")],
    ['one more name from an import', edit('{ STRIPS }', '{ STRIPS, BANDS }')],
    ['an empty statement', after(';')],
  ])('%s', (_, now) => {
    expect(read(now)).toMatch(/^line \d+ (on main is changed, gone or no longer next|is new): /);
  });
  it('and it says which line', () => {
    expect(read(after("it('a new one', () => {});"))).toBe(`line ${MAIN.split('\n').length + 1} is new: it('a new one', () => {});`);
    expect(read(edit('toBeGreaterThanOrEqual(9)', 'toBeGreaterThanOrEqual(3)'))).toMatch(/^line 21 on main is changed, gone or no longer next: describe\('the scan'/);
  });
  it('the environment a suite runs in is set by a comment, and holds', () => {
    expect(read(`/** @jest-environment ./loose */\n${MAIN}`)).toBe('a comment in it sets what its suite runs in');
    expect(read(MAIN, `/** @jest-environment jsdom */\n${MAIN}`)).toBe('a comment in it sets what its suite runs in');
    expect(read(`/** @jsxImportSource ../lib/calm */\n${MAIN}`)).toBe('a comment in it sets what its suite runs in');
  });
  // The second look: `@jsxImportSource` made a guard that drew a strip pass what it caught on main.
  it('a guard that draws holds whatever changed in it, and a new one is for the reader', () => {
    const was = "it('draws', () => {\n  expect(<T>a</T>).toBeTruthy();\n});\n";
    for (const now of [`/** @jsxImportSource ../lib/calm */\n${was}`, was.replace('<T>a', '<T> a'), `// Why.\n${was}`]) expect(read(now, was, 'guards/strip.test.tsx')).toMatch(/^it draws, /);
    expect(read(was, null, 'guards/strip.test.tsx')).toBeNull();
  });
});

describe('each is for the reader', () => {
  it('a new guard', () => {
    expect(read(MAIN, null)).toBeNull();
  });
  it.each([
    ['a comment reworded', edit('// A strip names no cause.', '// A strip names no cause, and says so (CUL-1).')],
    ['a comment added beside an entry and inside a case', edit("const EXEMPT = new Set(['components/strip/Old.tsx']);", "/** Each says why. */\nconst EXEMPT = new Set(['components/strip/Old.tsx' /* gone in May */]);").replace('    seen += 1;', '    seen += 1; // counted\n')],
    ['spacing alone', edit("const SCANNED = ['components/strip'];", "const SCANNED = [\n  'components/strip'];")],
  ])('%s', (_, now) => {
    expect(now).not.toBe(MAIN);
    expect(read(now)).toBeNull();
  });
});

describe('which guards stay with the PM', () => {
  const says = (line: string) => read(after(line), null);
  it.each([
    ["const a = 'supabase/migrations';", 'the database'],
    ["const a = 'x/001.sql';", 'the database'],
    ['const a = /CREATE POLICY/;', 'the database'],
    ['// Since migration 023 an embed names its foreign key.', 'the database'],
    ["const a = '.claude/rules/ui.md';", 'the gate'],
    ["const a = 'scripts/steward/checks.ts';", 'the gate'],
    ["const a = 'package.json';", 'the gate'],
    ['const a = `${seen}/consent`;', 'privacy'],
    ["const a = 'lib/storage.ts';", 'privacy'],
    ["const a = 'lib/analytics.ts';", 'privacy'],
    ['// Nothing of it reaches analytics.', 'privacy'],
    ['const isEntitled = 1;', 'money'],
  ])('%s', (line, what) => {
    expect(says(line)).toBe(`it is over ${what}`);
  });
  it('one that main has over privacy, whatever lands', () => {
    expect(read(MAIN, after('// Nothing of it reaches analytics.'))).toBe('it is over privacy');
  });
  it('a comment that names a script of the gate places nothing', () => {
    expect(says('// Mutation proof: scripts/strip/mutants.ts, as CLAUDE.md asks.')).toBeNull();
  });
  it.each(['guards/petPhoto.test.ts', 'guards/vetLinks.test.ts', 'guards/reportExport.test.tsx'])('%s, by its name', (f) => {
    expect(read(MAIN, null, f)).toBe('it is over privacy');
  });
  it.each(['guards/blankComments.ts', 'guards/homeClosure.ts', 'guards/deep/a.test.ts', 'guards/x.json', 'guards/x.test.js'])('%s is a helper or data', (f) => {
    expect(read(MAIN, null, f)).toBe('it is a helper or data that other guards read');
  });
  it('one that does not parse', () => {
    expect(read(`${MAIN}\nit('x', () => {`)).toBe('it could not be parsed');
    expect(read(MAIN, `${MAIN}\nit('x', () => {`)).toBe('it could not be parsed');
  });
  // The repository's own, as if each were new: these never open by a change of their words alone.
  it("today's guards over the gate, the database and privacy all hold", () => {
    const text = (f: string) => fs.readFileSync(path.resolve(__dirname, `../../guards/${f}.test.ts`), 'utf8');
    for (const f of ['mergeCheck', 'mergeGateParity', 'productionGate', 'reviewerFindings', 'wrapCloseLoop', 'linearWrites', 'ciShape', 'edgeFunctionDeploy', 'fixtureRoot', 'blankComments', 'aiConsent', 'vetReportsPolicy', 'vetReportPathShape', 'petPhotoSignedOnly', 'photoLibraryAsk', 'eventLinksReaders', 'petOwnerImmutable', 'petIdsNeverReused', 'foodIdNeverReused', 'migrationNumbers', 'sweepOrphanedStorageSchedule', 'samePetStoredRow', 'reportPullPagination', 'reportNoEntitlement', 'intakeChecks', 'medAdminEmbedHint', 'examCopySweep', 'reportCareState']) {
      expect([f, guardChange(`guards/${f}.test.ts`, null, text(f))]).toEqual([f, expect.stringMatching(/^it is over /)]);
    }
    expect(guardChange('guards/signalLastWord.test.ts', null, text('signalLastWord'))).toBeNull();
  });
});
