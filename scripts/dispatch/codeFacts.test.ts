// What the script reads from the repository itself, where being wrong is quiet: which switches
// the code reads through the allowlist, and which merges were undone on main.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ALLOWLIST_FLAG_KEYS } from '../../lib/appConfig';
import { ENGINE_KEYS } from '../../supabase/functions/_shared/engineFlags';
import { fingerprintFunctions } from '../edge-deploy/fingerprint';
import { allowlistKeysFromCode, productionLibFromCode, rollbacksOnMain, type Git } from './codeFacts.ts';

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

describe('the merges that were undone on main', () => {
  const ledger = (...rollbacks: object[]) => JSON.stringify({ rollbacks });
  const TWO = ledger({ pr: 501, why: 'it broke the build', by: 'the gate' }, { pr: 502 });
  const undone = [{ pr: 501, why: 'it broke the build' }, { pr: 502, why: undefined }];
  // A stand-in for git: what `fetch` and `show` answer, or that they fail. It keeps the order.
  const git = (answers: { fetch?: string; show?: string }) => {
    const asked: string[] = [];
    const run: Git = ([verb, ...rest]) => {
      asked.push([verb, ...rest].join(' '));
      const answer = answers[verb as 'fetch' | 'show'];
      if (answer === undefined) throw new Error(`fatal: ${verb}`);
      return answer;
    };
    return { run, asked };
  };

  it('are read from main as it is now: fetched first, then its ledger, every line of it', () => {
    const { run, asked } = git({ fetch: '', show: TWO });
    expect(rollbacksOnMain({ fetch: true, run })).toStrictEqual(undone);
    expect(asked).toEqual(['fetch --quiet origin main', 'show origin/main:scripts/steward/rollbacks.json']);
  });

  it('are none when main says so', () => {
    expect(rollbacksOnMain({ fetch: true, run: git({ fetch: '', show: ledger() }).run })).toEqual([]);
  });

  // A dispatcher runs for days, and its copy of main is as old as its last fetch. "Not read"
  // stops the start; an old list, or an empty one, would let a row follow code that is gone.
  it.each<[string, { fetch?: string; show?: string }]>([
    ['the fetch failed, though an older copy of it is there', { show: TWO }],
    ['main has no such file', { fetch: '' }],
    ['the file is no JSON', { fetch: '', show: '<<<<<<< HEAD' }],
    ['the file has another shape', { fetch: '', show: '[]' }],
    ['the file is empty', { fetch: '', show: '' }],
  ])('are not read when %s', (_k, answers) => {
    expect(rollbacksOnMain({ fetch: true, run: git(answers).run })).toBeUndefined();
  });

  describe('with no fetch, as the tests run it', () => {
    it("are main's last known copy, before this checkout's own", () => {
      const { run, asked } = git({ show: TWO });
      expect(rollbacksOnMain({ fetch: false, run })).toStrictEqual(undone);
      expect(asked).toEqual(['show origin/main:scripts/steward/rollbacks.json']);
    });
    it("are this checkout's when there is no copy of main, and not read when it has none either", () => {
      const read = (m: Module) => m.rollbacksOnMain({ fetch: false, run: git({}).run });
      expect(from({ 'scripts/steward/rollbacks.json': TWO }, read)).toStrictEqual(undone);
      expect(from({}, read)).toBeUndefined();
    });
  });
});
