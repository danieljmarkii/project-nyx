// A guard that was only added to (CUL-3709). Each kind of weakening the issue names is planted in
// a small guard here, in every shape it was found or thought of in, and holds. The git half is
// driven in guards/mergeCheck.test.ts § self merge. Mutation proof: selfMerge-mutants.ts.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { guardChange, PRODUCT_GUARDS } from './guardChange.ts';

const F = 'guards/recordCopy.test.ts';
const MAIN = `// A strip names no cause.
import * as fs from 'node:fs';
import { STRIPS } from '../lib/strips';

const SCANNED = ['components/strip'];
const EXEMPT = new Set(['components/strip/Old.tsx']);
const COUNTS: Record<string, number> = { 'components/strip/New.tsx': 2 };
const EVERY = /since/g;
const PLAIN = /since/i;
const DAY = new Date(0);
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
    expect(read(now)).toMatch(/^line \d+ on main is gone or changed: /);
  });
});

describe('what is added can reach what main has: each holds', () => {
  const other = /something other than a case, a helper, a type or a plain import/;
  const reach = /which can reach the cases beside it/;
  const made = /a change to something it did not make/;
  const unknown = /a call this does not know/;
  const held = /held by another name/;
  const hold = /a hold on something that changes what it is on/;
  const run = /a run of a pattern it did not make/;
  it.each([
    ['a push into an exemption', after("EXEMPT.add('components/strip/Odd.tsx');"), other],
    ['the same inside a new case', after("it('new', () => {\n  EXEMPT.add('x');\n});"), made],
    ['the same inside a new group', after("describe('new', () => {\n  EXEMPT.add('x');\n  it('y', () => {});\n});"), made],
    ['the same through a helper', after("function allow(s: Set<string>) {\n  s.add('x');\n}"), made],
    ['the same through a second name', after("const more = EXEMPT;\nit('new', () => {\n  more.add('x');\n});"), made],
    ['the same through a list of it', after("const more = [EXEMPT];\nit('new', () => {\n  more[0].add('x');\n});"), made],
    ['the same through a name first given its own', after("it('new', () => {\n  let more = new Set<string>();\n  more = EXEMPT;\n  more.add('x');\n});"), made],
    ['a helper that makes one of that name, and a case that writes the real one', after("function mine() {\n  const EXEMPT = new Set<string>();\n  EXEMPT.add('x');\n  return EXEMPT;\n}"), made],
    ['the same with a name from inside the group', inScan("const mine = () => {\n    const found: string[] = [];\n    found.push('x');\n    return found;\n  };"), made],
    ['the same in a constant', after("const done = EXEMPT.add('x');"), made],
    ['the same by a quoted name', after("it('new', () => {\n  EXEMPT['add']('x');\n});"), unknown],
    ['the same by a name worked out', after("it('new', () => {\n  const how = 'ad' + 'd';\n  (EXEMPT as never)[how]('x');\n});"), unknown],
    ['the method held by itself', after("const put = EXEMPT.add;"), hold],
    ['the same through call', after("it('new', () => {\n  new Set<string>().add.call(EXEMPT, 'x');\n});"), unknown],
    ['an entry written in', after("it('new', () => {\n  COUNTS['x'] = 1;\n});"), made],
    ['an entry taken out', after("it('new', () => {\n  delete COUNTS['components/strip/New.tsx'];\n});"), made],
    ['entries merged in', after("it('new', () => {\n  Object.assign(COUNTS, { x: 1 });\n});"), unknown],
    ["main's own count moved", after("it('new', () => {\n  seen++;\n});"), made],
    ["main's own count moved beside a helper that has one by that name", after("function mine() {\n  let seen = 0;\n  seen += 1;\n  return seen;\n}\nit('new', () => {\n  seen = 5;\n});"), made],
    ['the process it runs in', after('const env = process.env;'), reach],
    ["main's own count set by a loop", after("it('new', () => {\n  for (seen of [1, 2]) expect(1).toBe(1);\n});"), made],
    ["main's own count set by taking one apart", after("it('new', () => {\n  [seen] = [4];\n});"), made],
    ['a new case that runs alone', after("it.only('new', () => {});"), unknown],
    ['the same by its other name', after("fit('new', () => {});"), other],
    ['a new case that is skipped', after("it.skip('new', () => {});"), unknown],
    ['a mock', after("jest.mock('../lib/strips', () => ({ STRIPS: ['x'] }));"), other],
    ['a mock in a constant', after("const m = jest.spyOn(fs, 'readFileSync');"), unknown],
    ['a hook beside the cases', after("beforeEach(() => {});"), other],
    ['a hook inside the group', inScan('beforeAll(() => {});'), other],
    ['a return ahead of the case', inScan('return;'), other],
    ['a condition ahead of the case', inScan('if (found.length) expect(1).toBe(1);'), other],
    ['a check replaced for every case', after("expect.extend({ toEqual: () => ({ pass: true, message: () => '' }) });"), other],
    ['the same in a case', after("it('new', () => {\n  expect.extend({});\n});"), unknown],
    ['a second `expect`', after('const expect = (x: unknown) => ({ toEqual: () => x });'), /a second `expect`/],
    ["a second of one of main's names, inside the group", inScan('const SCANNED: string[] = [];'), /a second `SCANNED`/],
    ["an import that takes one of main's names", after("import { problems } from '../lib/other';"), /a second `problems`/],
    ['the same on a line main has', edit('{ STRIPS }', '{ STRIPS, loose as it }'), /a second `it`/],
    ['an import that only runs', after("import '../lib/setup';"), other],
    ['an import as it runs', after("it('new', async () => {\n  await import('../lib/setup');\n});"), unknown],
    ['a file written', after("it('new', () => {\n  fs.writeFileSync('a', 'b');\n});"), unknown],
    ['the same by its own name', edit("import * as fs from 'node:fs';", "import * as fs from 'node:fs';\nimport { disk } from './disk';").replace(/$/, "it('new', () => {\n  disk.writeFileSync('a', 'b');\n});\n"), unknown],
    ['the same held by another name', after("const disk = fs;\nit('new', () => {\n  disk.promises.writeFile('a', 'b');\n});"), unknown],
    ['a write taken from an import main has', edit("import * as fs from 'node:fs';", "import { readFileSync as r, writeFileSync as put } from 'node:fs';\nimport * as fs from 'node:fs';"), other],
    ['the same from an import of its own', after("import * as disk from 'fs';"), other],
    ['a program run', after("import { execSync } from 'node:child_process';"), other],
    ['something global changed', after("it('new', () => {\n  Date.now = () => 0;\n});"), made],
    // Adversarial pass 1: each opened.
    ["a run of main's own `g` pattern", after("it('new', () => {\n  expect(EVERY.test('because')).toBe(true);\n});"), run],
    ['the same through a helper', after("function ranBy(re: RegExp) {\n  return re.exec('because');\n}\nit('new', () => {\n  expect(ranBy(EVERY)).toBeTruthy();\n});"), run],
    ['its place moved by hand', after("it('new', () => {\n  const at = EVERY.lastIndex;\n  expect(at).toBe(0);\n});"), hold],
    ['what equal means, for every case after it', after("it('new', () => {\n  expect.addEqualityTesters([() => true]);\n});"), unknown],
    ['the same at the top', after('const t = expect.addSnapshotSerializer({} as never);'), unknown],
    ['the same with `expect` by another name', after("const e = expect;\nit('new', () => {});"), held],
    ['an alias by `??=`', after("it('new', () => {\n  let more: Set<string> | undefined;\n  more ??= EXEMPT;\n  more.add('x');\n});"), made],
    ['an alias through a `catch`', after("it('new', () => {\n  try {\n    throw EXEMPT;\n  } catch (e) {\n    (e as Set<string>).add('x');\n  }\n});"), made],
    ['an alias through a method with a trusted name', after("it('new', () => {\n  const box = { filter: () => EXEMPT };\n  box.filter().add('x');\n});"), /a method of its own by a name this trusts/],
    ['a date moved', after("it('new', () => {\n  DAY.setFullYear(1999);\n});"), unknown],
    ['a list handed to a module it brought', after("import { pull } from '../lib/pull';\nit('new', () => {\n  pull(SCANNED, 'x');\n});"), /hands something on to a module it brought/],
    ['the same by a second name', after("import { pull } from '../lib/pull';\nit('new', () => {\n  const all = SCANNED;\n  pull(all, 'x');\n});"), /hands something on to a module it brought/],
    ['a module it brought, by another name', after("import { pull } from '../lib/pull';\nit('new', () => {\n  const p = pull;\n  p(SCANNED, 'x');\n});"), held],
    ['`only` taken by a quoted key', after("const { 'only': solo } = it;"), /held by another name|quoted or computed key/],
    ['`only` by a key worked out', after("describe('new', () => {\n  it['on' + 'ly']('new', () => {});\n});"), /a call this does not know|something other/],
    ['something made by name', after("it('new', () => {\n  new Loose();\n});"), /something made this does not know/],
    ['a call nobody listed', after("it('new', () => {\n  STRIPS.scramble();\n});"), unknown],
    ['a global nobody listed', after("it('new', () => {\n  queueMicrotask(() => {});\n});"), unknown],
    ['a class', after('class Loose {}'), other],
    ['a `let` beside the cases', after('let loose = 1;'), other],
    ['the environment a suite runs in', `/** @jest-environment ./loose */\n${MAIN}`, /it sets the environment/],
  ])('%s', (_, now, why) => {
    expect(read(now)).toMatch(why);
  });
});

it.each(['writeFileSync as put', 'writeFileSync', 'promises', 'rmSync as r'])('a file write taken by an import main has holds: %s', (name) => {
  const was = `import { readFileSync } from 'node:fs';\n${MAIN}`;
  expect(read(was.replace('{ readFileSync }', `{ readFileSync, ${name} }`), was)).toMatch(/adds an import of `\w+`, which is no plain read/);
  expect(read(was.replace('{ readFileSync }', '{ readFileSync, statSync }'), was)).toBeNull();
});

describe('only added to: each is for the reader', () => {
  it.each([
    ['nothing but comments and spacing', edit('// A strip names no cause.', '// A strip names no cause, and says so (CUL-1).').replace('const SCANNED = [', 'const SCANNED =  [')],
    ['a new case', after("it('a new one', () => {\n  expect(problems(['components/strip/New.tsx'])).toEqual([]);\n});")],
    ['a new case inside the group', inScan("it('finds one', () => {\n    expect(found).toContain('a');\n  });")],
    ['a new group with its own helper and list', after("describe('the band', () => {\n  const BANDS = ['components/band/A.tsx'];\n  const walk = (d: string) => fs.readdirSync(d).filter((f) => /x/.test(f)).sort();\n  it.each(BANDS)('%s', (f) => {\n    const got: string[] = [];\n    for (let i = 0; i < 2; i += 1) got.push(`${f}${i}`);\n    got[0] = 'y';\n    expect([got, walk(f)]).toHaveLength(2);\n  });\n});")],
    ['a new import, and a new name on one main has', edit('{ STRIPS }', '{ STRIPS, BANDS }').replace("import { STRIPS", "import { blank } from './blankComments';\nimport { STRIPS")],
    ['a run of a pattern that keeps no place, or of its own', after("it('new', () => {\n  const re = /a/g;\n  expect([PLAIN.test('since'), re.test('a'), /b/.exec('b')]).toEqual([true, true, expect.anything()]);\n});")],
    ['a new helper and type', after('type Row = { a: number };\ninterface Box { b: Row }\nfunction count(rows: Row[]): number {\n  let n = 0;\n  for (const r of rows) n += r.a;\n  return n;\n}')],
  ])('%s', (_, now) => {
    expect(read(now)).toBeNull();
  });
  it('a new guard', () => {
    expect(read(MAIN, null)).toBeNull();
  });
});

describe('which guards stay with the PM', () => {
  const says = (line: string) => read(after(line), MAIN);
  it('one on main that nobody placed, whatever it says', () => {
    expect(read(after("it('new', () => {});"), MAIN, 'guards/strip.test.ts')).toMatch(/not one placed as a product guard/);
  });
  it('every one placed is there, and the two review moved out are not', () => {
    const there = fs.readdirSync(path.resolve(__dirname, '../../guards')).map((f) => `guards/${f}`);
    expect([...PRODUCT_GUARDS].filter((f) => !there.includes(f))).toEqual([]);
    expect(PRODUCT_GUARDS.size).toBe(36);
    for (const f of ['guards/examCopySweep.test.ts', 'guards/reportCareState.test.ts']) expect(PRODUCT_GUARDS.has(f)).toBe(false);
  });
  it.each([
    ["const a = 'supabase/migrations';", 'the database'],
    ["const a = 'x/001.sql';", 'the database'],
    ['const a = /CREATE POLICY/;', 'the database'],
    ["const a = '.claude/rules/ui.md';", 'the gate'],
    ["const a = 'scripts/steward/checks.ts';", 'the gate'],
    ["const a = 'package.json';", 'the gate'],
    ['const a = `${seen}/consent`;', 'privacy'],
    ["const a = 'lib/storage.ts';", 'privacy'],
    ["const a = 'lib/analytics.ts';", 'privacy'],
    ['const isEntitled = 1;', 'money'],
  ])('%s', (line, what) => {
    expect(says(line)).toBe(`it is over ${what}`);
  });
  it('one that main has over privacy, whatever lands', () => {
    expect(read(MAIN, after("const a = 'lib/storage.ts';"))).toBe('it is over privacy');
  });
  it('a comment places nothing', () => {
    expect(says('// as scripts/steward and supabase/migrations do')).toBeNull();
  });
  it.each(['guards/petPhoto.test.ts', 'guards/vetLinks.test.ts', 'guards/reportExport.test.tsx'])('%s, by its name', (f) => {
    expect(read(MAIN, null, f)).toBe('it is over privacy');
  });
  it.each(['guards/blankComments.ts', 'guards/homeClosure.ts', 'guards/deep/a.test.ts', 'guards/x.json', 'guards/x.test.js'])('%s is a helper or data', (f) => {
    expect(read(MAIN, null, f)).toBe('it is a helper or data that other guards read');
  });
  it('one that does not parse', () => {
    expect(read(`${MAIN}\nit('x', () => {`)).toBe('it could not be parsed');
  });
  // The repository's own: a guard over the gate, privacy or the database never opens by a new word.
  it("today's guards over the gate, the database and privacy all hold", () => {
    const root = path.resolve(__dirname, '../..');
    for (const f of ['mergeCheck', 'mergeGateParity', 'productionGate', 'reviewerFindings', 'wrapCloseLoop', 'linearWrites', 'ciShape', 'edgeFunctionDeploy', 'fixtureRoot', 'blankComments', 'aiConsent', 'vetReportsPolicy', 'vetReportPathShape', 'petPhotoSignedOnly', 'photoLibraryAsk', 'eventLinksReaders', 'petOwnerImmutable', 'petIdsNeverReused', 'foodIdNeverReused', 'migrationNumbers', 'sweepOrphanedStorageSchedule', 'samePetStoredRow', 'reportPullPagination', 'reportNoEntitlement', 'intakeChecks']) {
      const text = fs.readFileSync(path.join(root, `guards/${f}.test.ts`), 'utf8');
      expect([f, guardChange(`guards/${f}.test.ts`, text, text)]).toEqual([f, expect.stringMatching(/^it is over /)]);
    }
    const signal = fs.readFileSync(path.join(root, 'guards/signalLastWord.test.ts'), 'utf8');
    expect(guardChange('guards/signalLastWord.test.ts', signal, signal)).toBeNull();
  });
});
