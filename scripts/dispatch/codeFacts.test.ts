// What the script reads from the repository itself, where being wrong is quiet: which switches
// the code reads through the allowlist, and what main says now: the merges undone there, and
// whether a go still counts.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ALLOWLIST_FLAG_KEYS } from '../../lib/appConfig';
import { ENGINE_KEYS } from '../../supabase/functions/_shared/engineFlags';
import { fingerprintFunctions } from '../edge-deploy/fingerprint';
import { PUBLIC_BUILD_SHIPPED } from '../steward/selfMerge.ts';
import { allowlistKeysFromCode, factsOnMain, productionLibFromCode, type Git } from './codeFacts.ts';
import { ONE_GO_AFTER_PUBLIC } from './go.ts';

jest.mock('../../lib/supabase', () => ({ supabase: {} }));

// The same module, run from another checkout: it takes its folder when it loads.
type Module = typeof import('./codeFacts.ts');
function from<T>(files: Record<string, string>, ask: (m: Module) => T): T {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  const cwd = jest.spyOn(process, 'cwd').mockReturnValue(folder);
  let said!: T;
  jest.isolateModules(() => {
    said = ask(require('./codeFacts.ts') as Module);
  });
  cwd.mockRestore();
  fs.rmSync(folder, { recursive: true });
  return said;
}

describe('the switches the code reads through the allowlist', () => {
  // A key too many reads a live switch as dark, and one too few asks about a dark one.
  it('are the ones the app and the engines export, each once, and nothing else', () => {
    const keys = allowlistKeysFromCode()!;
    expect([...keys].sort()).toEqual([...new Set<string>([...ALLOWLIST_FLAG_KEYS, ...ENGINE_KEYS])].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  // One list read and the other lost would be half an answer, and no list is no answer.
  const APP = { 'lib/appConfig.ts': "export const ALLOWLIST_FLAG_KEYS = [\n  // the owner's switch\n  'a_key',\n] as const" };
  const ENGINES = { 'supabase/functions/_shared/engineFlags.ts': "export const ENGINE_KEYS = ['b_key', 'a_key'] as const" };
  const NONE = { 'supabase/functions/_shared/engineFlags.ts': 'export const ENGINE_KEYS = [] as const' };
  it.each<[string, Record<string, string>, string[] | undefined]>([
    ['both lists', { ...APP, ...ENGINES }, ['a_key', 'b_key']],
    ["the app's list alone", APP, undefined],
    ["the engines' list alone", ENGINES, undefined],
    ['a list that is empty', { ...APP, ...NONE }, undefined],
    ['neither', {}, undefined],
  ])('from a checkout with %s', (_k, files, keys) => {
    expect(from(files, (m) => m.allowlistKeysFromCode())).toEqual(keys);
  });
});

describe('the lib/ files production runs', () => {
  // The deploy's own list, by a parser. A file this one misses is a fourth production write nobody
  // counts, and one too many asks the PM for a merge that deploys nothing.
  it('are the ones the deploy finds in the functions', () => {
    const deployed = Object.values(fingerprintFunctions(process.cwd())).flatMap((f) => f.closure);
    expect(productionLibFromCode()).toEqual([...new Set(deployed)].filter((f) => f.startsWith('lib/')).sort());
  });

  it('through every form of import, a file in between and a cycle, and never from a comment', () => {
    const files = {
      'supabase/functions/one/index.ts': [
        "import { a } from '../../../lib/a.ts';",
        "import type { B } from '../../../lib/b';",
        "export * from '../_shared/bridge.ts';",
        "import '../../../lib/bare.ts';",
        "type D = import('../../../lib/d.ts').D;",
        "const e = await import('../../../lib/e/index.ts');",
        "import { serve } from 'https://example.test/lib/far.ts';",
        "// import { x } from '../../../lib/said.ts';",
        "/* it carries `import type { … } from '../../../lib/said.ts'` */",
        "import { gone } from '../../../lib/gone.ts';",
      ].join('\n'),
      'supabase/functions/_shared/bridge.ts': "import {\n  c,\n} from '../../../lib/c.ts';",
      'supabase/functions/two/index.ts': "import list from '../../../lib/list.json';",
      'supabase/functions/three/notes.ts': "import '../../../lib/said.ts';",
      'lib/a.ts': "import './b';\nimport './a.ts';",
      'lib/b.ts': "import './a';\nimport { p } from './panel';",
      'lib/panel.tsx': "import './f';",
      'lib/f/index.ts': '',
      ...Object.fromEntries(['bare.ts', 'c.ts', 'd.ts', 'e/index.ts', 'said.ts', 'other.ts', 'list.json'].map((f) => [`lib/${f}`, ''])),
    };
    expect(from(files, (m) => m.productionLibFromCode())).toEqual(['a.ts', 'b.ts', 'bare.ts', 'c.ts', 'd.ts', 'e/index.ts', 'f/index.ts', 'list.json', 'panel.tsx'].map((f) => `lib/${f}`));
  });

  it.each<[string, Record<string, string>]>([
    ['no functions folder', { 'lib/a.ts': '' }],
    ['no function in it', { 'supabase/functions/_shared/a.ts': '' }],
  ])('are not known from a checkout with %s', (_k, files) => {
    expect(from(files, (m) => m.productionLibFromCode())).toBeUndefined();
  });
});

describe('what main says now', () => {
  const [LEDGER, GATE, GO] = ['scripts/steward/rollbacks.json', 'scripts/steward/selfMerge.ts', 'scripts/dispatch/go.ts'];
  const ledger = (...rollbacks: object[]) => JSON.stringify({ rollbacks });
  const TWO = ledger({ pr: 501, why: 'it broke the build', by: 'the gate', date: '2026-12-20' }, { pr: 502 });
  const undone = [{ pr: 501, why: 'it broke the build', at: '2026-12-20T23:59:59Z' }, { pr: 502, why: undefined, at: undefined }];
  const SHIPPED = { [GATE]: 'const A = 1;\nexport const PUBLIC_BUILD_SHIPPED = true; // the first one\n' };
  // A stand-in for git: what main holds, whether it can be fetched, and when each line of the ledger
  // was written. It keeps what was asked.
  const git = (main: Record<string, string>, fetches = true, written: Record<string, string> = {}, changed: string | null = '') => {
    const asked: string[] = [];
    const run: Git = (args) => {
      asked.push(args.join(' '));
      const text = args[0] === 'fetch' ? (fetches ? '' : undefined) : args[0] === 'log' ? written[args[3]] : args[0] === 'diff' ? changed ?? undefined : main[args[1].replace('origin/main:', '')];
      if (text === undefined) throw new Error(`fatal: ${args[0]}`);
      return text;
    };
    return { run, asked };
  };

  it('is read from main as it is now: fetched first, then its three files, every line of the ledger', () => {
    const { run, asked } = git({ [LEDGER]: TWO, ...SHIPPED });
    expect(factsOnMain({ fetch: true, run })).toStrictEqual({ rollbacks: undone, publicBuild: true, renewed: undefined, newer: [] });
    expect(asked.filter((x) => !/^(?:log|diff) /.test(x))).toEqual(['fetch --quiet origin main', ...[LEDGER, GATE, GO].map((f) => `show origin/main:${f}`)]);
    expect(factsOnMain({ fetch: true, run: git({ [LEDGER]: ledger() }).run }).rollbacks).toEqual([]);
  });

  // The ledger holds the day alone, and a row asked for again that day was asked for before the
  // merge was undone or after it. The commit that wrote its line knows the minute.
  it('dates an undone merge by the commit that wrote its line, and by the end of its day where no commit is found', () => {
    const { run, asked } = git({ [LEDGER]: TWO }, true, { '-S"pr": 501,': '2026-12-20T15:04:05+00:00\n' });
    expect(factsOnMain({ fetch: true, run }).rollbacks!.map((r) => r.at)).toEqual(['2026-12-20T15:04:05+00:00', undefined]);
    expect(asked.filter((x) => x.startsWith('log '))).toEqual([501, 502].map((n) => `log -1 --format=%cI -S"pr": ${n}, origin/main -- ${LEDGER}`));
    // Found, and empty: git says nothing, and no error.
    expect(factsOnMain({ fetch: true, run: git({ [LEDGER]: TWO }, true, { '-S"pr": 501,': '\n' }).run }).rollbacks![0].at).toBe('2026-12-20T23:59:59Z');
  });

  // A cloud checkout holds the last 50 commits. Older than those, a line reads as written by the oldest.
  it('takes no commit from days after the day the ledger gives', () => {
    const at = (wrote: string) => factsOnMain({ fetch: true, run: git({ [LEDGER]: TWO }, true, { '-S"pr": 501,': wrote, '-S"pr": 502,': wrote }).run }).rollbacks!.map((r) => r.at);
    expect(at('2026-12-24T10:00:00+00:00')).toEqual(['2026-12-20T23:59:59Z', '2026-12-24T10:00:00+00:00']);
    // The evening of the 20th in Chicago.
    expect(at('2026-12-21T04:10:00+00:00')[0]).toBe('2026-12-21T04:10:00+00:00');
  });

  // A dispatcher runs for days, and its copy of main is as old as its last fetch. "Not read"
  // stops the start; an old list, or an empty one, would let a row follow code that is gone.
  it('is not read at all when the fetch failed, though an older copy of it is there', () => {
    expect(factsOnMain({ fetch: true, run: git({ [LEDGER]: TWO, ...SHIPPED }, false).run })).toEqual({});
  });
  it.each<[string, Record<string, string>]>([
    ['main has no such file', {}],
    ['the file is no JSON', { [LEDGER]: '<<<<<<< HEAD' }],
    ['the file has another shape', { [LEDGER]: '[]' }],
    ['the file is empty', { [LEDGER]: '' }],
  ])('leaves the merges undone there not read when %s, and reads the rest', (_k, main) => {
    expect(factsOnMain({ fetch: true, run: git({ ...main, ...SHIPPED }).run })).toEqual({ publicBuild: true, newer: [] });
  });

  // A go ends with the first public build, and the constant that says so is on main, not in the
  // checkout of a session that has run since before it shipped.
  it.each<[string, string, boolean | undefined]>([
    ['shipped', 'export const PUBLIC_BUILD_SHIPPED = true;', true],
    ['not yet', 'export const PUBLIC_BUILD_SHIPPED = false;', false],
    ['in a comment alone', '// export const PUBLIC_BUILD_SHIPPED = true;', undefined],
    ['as something to work out', 'export const PUBLIC_BUILD_SHIPPED = shipped();', undefined],
    ['nowhere', '', undefined],
  ])('the first public build, said to be %s', (_k, text, says) => {
    expect(factsOnMain({ fetch: true, run: git({ [GATE]: text }).run }).publicBuild).toBe(says);
  });

  it("the PM's yes to going on after it, in the line that holds it", () => {
    const line = /^export const ONE_GO_AFTER_PUBLIC\b.*$/m.exec(fs.readFileSync(GO, 'utf8'))![0];
    const read = (text: string) => factsOnMain({ fetch: true, run: git({ [GO]: text }).run }).renewed;
    expect(read(`// a line above\n${line.replace(/= .*$/, "= { on: '2027-02-01', issue: 'CUL-1' };")}\n`)).toEqual({ on: '2027-02-01', issue: 'CUL-1' });
    expect(read(line.replace(/= .*$/, '= null;'))).toBeUndefined();
    expect(read(`// ${line.replace(/= .*$/, "= { on: '2027-02-01', issue: 'CUL-1' };")}`)).toBeUndefined();
    expect(read(line.replace(/= .*$/, "= { on: '', issue: 'CUL-1' };"))).toBeUndefined();
  });

  // One chat runs a project to its end, so a fix to dispatch that merged since would never reach it.
  describe('a newer dispatch than the one this checkout runs', () => {
    const newer = (changed: string | null) => factsOnMain({ fetch: true, run: git({}, true, {}, changed).run }).newer;
    it('is each file main has changed since, but for what only proves it and what is read from main anyway', () => {
      const proofs = ['scripts/dispatch/plan.test.ts', 'scripts/dispatch/mutants.ts', 'scripts/dispatch/mutants/plan.ts', 'scripts/dispatch/fixtures/page.ts', 'scripts/steward/checks-mutants.ts', LEDGER];
      const runs = ['.claude/commands/dispatch.md', 'scripts/dispatch/plan.ts', 'scripts/steward/merge-check.sh'];
      expect(newer([...runs, ...proofs, ''].join('\n'))).toEqual(runs);
      expect(newer(`${proofs.join('\n')}\n`)).toEqual([]);
    });
    it('is asked for by its own files alone, from where this checkout left main', () => {
      const { run, asked } = git({});
      factsOnMain({ fetch: true, run });
      expect(asked.filter((x) => x.startsWith('diff '))).toEqual(['diff --name-only HEAD...origin/main -- scripts/dispatch scripts/steward scripts/kept scripts/linear .claude/commands/dispatch.md .claude/skills/steward']);
    });
    it('is not known where git cannot say', () => {
      expect(newer(null)).toBeUndefined();
    });
  });

  describe('with no fetch, as the tests run it', () => {
    it("is main's last known copy, before this checkout's own", () => {
      const { run, asked } = git({ [LEDGER]: TWO, ...SHIPPED });
      expect(factsOnMain({ fetch: false, run })).toMatchObject({ rollbacks: undone, publicBuild: true });
      expect(asked[0]).toBe(`show origin/main:${LEDGER}`);
    });
    it("is this checkout's when there is no copy of main, and not read when it has none either", () => {
      const read = (m: Module) => m.factsOnMain({ fetch: false, run: git({}).run });
      expect(from({ [LEDGER]: TWO, ...SHIPPED }, read)).toStrictEqual({ rollbacks: undone, publicBuild: true, renewed: undefined, newer: undefined });
      expect(from({}, read)).toEqual({});
      // The two constants as they stand in the code, so a line written another way is not lost.
      expect(factsOnMain({ fetch: false, run: git({}).run })).toMatchObject({ publicBuild: PUBLIC_BUILD_SHIPPED, renewed: ONE_GO_AFTER_PUBLIC ?? undefined });
    });
  });
});
