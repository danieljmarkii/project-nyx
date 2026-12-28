// Facts the dispatch script reads from the repository's own files rather than from the
// dispatcher (CUL-1872): what a hand-written list could get wrong, and where being wrong is
// QUIET. Read-only; its one network call is the fetch of main that `factsOnMain` makes.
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

// What main says now: the merges that were undone there (CUL-2885), whether the first public build
// has shipped, which ends every go, the PM's yes to going on after it (CUL-3367), and whether it has
// a newer dispatch than this checkout runs. GitHub calls an undone PR merged for ever, so the rows
// waiting on it would start over code that is not there.
// A dispatcher's checkout is as old as its session, so main is fetched first, as rollback-cli.ts
// does, and a fetch that fails is not read. With no fetch (the tests, and `run` stands in for git
// in them), main's last known copy, then this checkout's. Each is undefined when it cannot be read.
const ROLLBACKS = 'scripts/steward/rollbacks.json';
const GATE = 'scripts/steward/selfMerge.ts';
const GO = 'scripts/dispatch/go.ts';
// What a dispatcher runs and reads of its own, but for what only proves it. The list of merges that
// were undone is read from main above.
const OWN = ['scripts/dispatch', 'scripts/steward', 'scripts/kept', 'scripts/linear', '.claude/commands/dispatch.md', '.claude/skills/steward'];
const APART = /\.test\.ts$|mutants|\/fixtures\/|rollbacks\.json$/;
export type Git = (args: string[]) => string;
export type OnMain = { rollbacks?: { pr: number; why?: string; at?: string }[]; publicBuild?: boolean; renewed?: { on: string; issue: string }; newer?: string[] };
const git: Git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 });
export function factsOnMain(o: { fetch: boolean; run?: Git }): OnMain {
  const run = o.run ?? git;
  const tried = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined; // no such ref, no network, or another shape: the next copy, or the caller's word
    }
  };
  if (o.fetch && tried(() => run(['fetch', '--quiet', 'origin', 'main'])) === undefined) return {};
  const read = <T>(file: string, of: (text: string) => T): T | undefined =>
    tried(() => of(run(['show', `origin/main:${file}`]))) ?? (o.fetch ? undefined : tried(() => of(fs.readFileSync(path.join(ROOT, file), 'utf8'))));
  // The ledger holds the day, and the commit that wrote its line the time: a row asked for again that
  // same day was asked for before the undo or after it. With no such commit here, the day's end: a
  // checkout that holds only the newest history gives the oldest commit it has, which is days later.
  const undoneAt = (r: { pr: number; date?: string }) => {
    const wrote = tried(() => run(['log', '-1', '--format=%cI', `-S"pr": ${r.pr},`, 'origin/main', '--', ROLLBACKS]).trim());
    const ends = r.date && `${r.date}T23:59:59Z`;
    return wrote && !(Date.parse(wrote) - Date.parse(ends ?? '') > 24 * 3_600_000) ? wrote : ends;
  };
  return {
    rollbacks: read(ROLLBACKS, (text) => (JSON.parse(text) as { rollbacks: { pr: number; why?: string; date?: string }[] }).rollbacks.map((r) => ({ pr: r.pr, why: r.why, at: undoneAt(r) }))),
    publicBuild: read(GATE, (text) => {
      const says = /^export const PUBLIC_BUILD_SHIPPED = (true|false);/m.exec(text)?.[1];
      return says === undefined ? undefined : says === 'true';
    }),
    renewed: read(GO, (text) => {
      const [, on, issue] = /^export const ONE_GO_AFTER_PUBLIC\b[^=]*= \{ on: '([^']+)', issue: '([^']+)' \};/m.exec(text) ?? [];
      return on && issue ? { on, issue } : undefined;
    }),
    // One chat runs a project to its end (CUL-3367), so what merged since it began never reaches it.
    newer: o.fetch ? tried(() => run(['diff', '--name-only', 'HEAD...origin/main', '--', ...OWN]).split('\n').filter((f) => f && !APART.test(f))) : undefined,
  };
}
