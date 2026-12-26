// Facts the dispatch script reads from the repository's own files rather than from the
// dispatcher (CUL-1872): what a hand-written list could get wrong, and where being wrong is
// QUIET. Read-only; its one network call is the fetch of main that `rollbacksOnMain` makes.
//
// WHY. The sort's dark proof honours the `{"enabled": false, "allowlist": []}` object only for
// a key the code reads through the allowlist resolver. A kill switch read by
// `resolveFlagValue(raw, true)` turns every non-boolean into its fallback, so the same object
// is ON for every account (adversarial pass 2). The lists of allowlist-read keys live in the
// code; a facts file is never trusted for them.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

// The repository root: the CLI and jest both run from it. A root that lacks the files reads
// as unreadable, which fails the run (never a guess).
const ROOT = process.cwd();

function readList(rel: string, name: string): string[] | undefined {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return undefined;
  const src = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, ''); // a comment's apostrophe is no quote
  const m = new RegExp(`export const ${name}\\b[^=]*=\\s*\\[([^\\]]*)\\]`).exec(src);
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : undefined;
}

// `lib/appConfig.ts` ALLOWLIST_FLAG_KEYS and `_shared/engineFlags.ts` ENGINE_KEYS. Undefined
// when either cannot be read: the caller fails the run rather than guess.
export function allowlistKeysFromCode(): string[] | undefined {
  const a = readList('lib/appConfig.ts', 'ALLOWLIST_FLAG_KEYS');
  const b = readList('supabase/functions/_shared/engineFlags.ts', 'ENGINE_KEYS');
  return a && b && a.length && b.length ? [...new Set([...a, ...b])] : undefined;
}

// The `lib/` files an Edge Function reaches through its imports, so a merge that edits one deploys
// it (.claude/rules/edge-functions.md). A row that writes one counts against the three writing
// production, and a list left out let a fourth start in silence (CUL-3367). The deploy works out
// the same list with a parser (scripts/edge-deploy/fingerprint.ts), too slow for every run; a test
// holds this one to it. Undefined when there is no function to read.
const COMMENT = /\/\*[\s\S]*?\*\/|\/\/.*$/gm; // one that quotes an import imports nothing
const IMPORT = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
export function productionLibFromCode(): string[] | undefined {
  const dir = path.join(ROOT, 'supabase/functions');
  if (!fs.existsSync(dir)) return undefined;
  const isFile = (f: string) => fs.existsSync(f) && fs.statSync(f).isFile();
  const files = fs.readdirSync(dir).map((d) => path.join(dir, d, 'index.ts')).filter(isFile);
  if (!files.length) return undefined;
  // The list grows as it is read: each file once, then what it imports.
  for (const file of files) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    for (const [, spec] of fs.readFileSync(file, 'utf8').replace(COMMENT, '').matchAll(IMPORT)) {
      const at = path.resolve(path.dirname(file), spec);
      const hit = [at, `${at}.ts`, `${at}.tsx`, path.join(at, 'index.ts')].find(isFile);
      if (hit && !files.includes(hit)) files.push(hit);
    }
  }
  return files.map((f) => path.relative(ROOT, f)).filter((f) => f.startsWith('lib/')).sort();
}

// The merges that were undone on main (CUL-2885). GitHub calls such a PR merged for ever, so
// the rows waiting on it would start over code that is not there. A dispatcher's checkout is as
// old as its session, so main is fetched first, as rollback-cli.ts does, and a fetch that fails
// is not read. With no fetch (the tests, and `run` stands in for git in them), main's last
// known copy, then this checkout's. Undefined when it cannot be read.
const ROLLBACKS = 'scripts/steward/rollbacks.json';
export type Git = (args: string[]) => string;
const git: Git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
export function rollbacksOnMain(o: { fetch: boolean; run?: Git }): { pr: number; why?: string }[] | undefined {
  const run = o.run ?? git;
  const main = () => run(['show', `origin/main:${ROLLBACKS}`]);
  const copies = o.fetch ? [() => (run(['fetch', '--quiet', 'origin', 'main']), main())] : [main, () => fs.readFileSync(path.join(ROOT, ROLLBACKS), 'utf8')];
  for (const read of copies) {
    try {
      const { rollbacks } = JSON.parse(read()) as { rollbacks: { pr: number; why?: string }[] };
      return rollbacks.map((r) => ({ pr: r.pr, why: r.why }));
    } catch {
      continue; // no such ref, no network, or not the ledger's shape: the next copy, or the caller's word
    }
  }
  return undefined;
}
