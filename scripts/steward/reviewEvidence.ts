// Where each review's commit sits on the branch (CUL-2994), and what the fix a second look
// read changed (CUL-3385): the git half of rule 10, for selfMerge-cli.ts.

import { execFileSync, spawnSync } from 'node:child_process';

import { isTest } from './planRead.ts';
import { lookKey, lookLines, PRODUCT, reviewLines } from './selfMerge.ts';

export type Evidence = {
  afterReview: Record<string, string[] | string>;
  fixes: Record<string, string[] | string>;
  mainSince: Record<string, string[] | string>;
  back: Record<string, string[] | string>;
};

/** `files` are the ones the landing changes; `head` and `base` resolve to commits. */
export function reviewEvidence(body: string, base: string, head: string, files: string[], cwd?: string): Evidence {
  const git = (a: string[]) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
  const ok = (a: string[]) => spawnSync('git', a, { cwd, stdio: 'ignore' }).status === 0;
  const commit = (sha: string) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], { cwd, encoding: 'utf8' }).stdout.trim();
  const headSha = git(['rev-parse', `${head}^{commit}`]);
  // The PR's files: what the landing changes, and what the branch had changed when the
  // review read it (a hunk taken out after the review is a change too). A file only main
  // brought in by a merge is neither, so a merge of main moves nothing the review read.
  const moved = (c: string, to: string) => {
    const fork = git(['merge-base', base, c]);
    const mine = new Set([...files, ...git(['diff', '--name-only', '--no-renames', fork, c]).split('\n').filter(Boolean)]);
    return git(['diff', '--name-only', '--no-renames', c, to]).split('\n').filter((f) => f && mine.has(f));
  };
  // What the branch itself says in a file at a commit: its lines against the main it holds
  // there. A merge of main edits a PR's file and leaves these alone, so it is no fix.
  const own = (c: string, f: string) => git(['diff', '-U0', '--no-renames', '--no-color', '--full-index', '--binary', git(['merge-base', base, c]), c, '--', f]).split('\n').filter((l) => !/^(@@|index |diff )/.test(l)).join('\n');
  const place = (sha: string): { c: string } | string => {
    const c = commit(sha);
    if (!c) return 'is not a commit this clone holds, or is ambiguous';
    if (!ok(['merge-base', '--is-ancestor', c, headSha])) return 'is not on this branch (not an ancestor of the head)';
    if (ok(['merge-base', '--is-ancestor', c, base])) return 'is already on the base, so the review read the base, not this branch';
    return { c };
  };

  const looks = lookLines(body).lines;
  const afterReview: Evidence['afterReview'] = {};
  for (const sha of new Set([...reviewLines(body).lines.map((l) => l.sha), ...looks.map((l) => l.to)])) {
    const at = place(sha);
    afterReview[sha] = typeof at === 'string' ? at : moved(at.c, headSha);
  }

  const fixes: Evidence['fixes'] = {};
  for (const l of looks) {
    const from = place(l.from);
    const to = place(l.to);
    if (typeof from === 'string') fixes[lookKey(l)] = `starts at ${l.from}, which ${from}`;
    else if (typeof to === 'string') fixes[lookKey(l)] = `ends at ${l.to}, which ${to}`;
    else if (!ok(['merge-base', '--is-ancestor', from.c, to.c])) fixes[lookKey(l)] = 'runs backwards: its end does not come after its start';
    else {
      // With no merge between the two, every change is the branch's own, a moved line included.
      const merged = git(['rev-list', '--merges', '--first-parent', `${from.c}..${to.c}`]) !== '';
      fixes[lookKey(l)] = moved(from.c, to.c).filter((f) => !merged || own(from.c, f) !== own(to.c, f));
    }
  }
  // What a later fix changed and the last one put back (CUL-3707). With no merge between, the file
  // is the same again. A merge of main moves the lines round the branch's own, so there it is back
  // when the branch says nothing new in it and what it no longer says or removes is main's doing.
  const text = (c: string, f: string) => (ok(['cat-file', '-e', `${c}:${f}`]) ? execFileSync('git', ['show', `${c}:${f}`], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }) : null);
  const said = (c: string, f: string) => {
    const base0 = git(['merge-base', base, c]);
    const lines = git(['diff', '-U0', '--no-renames', '--no-color', '--text', base0, c, '--', f]).split('\n').filter((l) => !/^(---|\+\+\+) /.test(l));
    const of = (sign: string) => new Set(lines.filter((l) => l.startsWith(sign)).map((l) => l.slice(1)));
    return { adds: of('+'), cuts: of('-'), main: new Set((text(base0, f) ?? '').split('\n')) };
  };
  const isBack = (from: string, to: string, f: string) => {
    if (text(from, f) === text(to, f)) return true;
    if (git(['rev-list', '--merges', '--first-parent', `${from}..${to}`]) === '') return false;
    const a = said(from, f);
    const b = said(to, f);
    return [...b.adds].every((l) => a.adds.has(l)) && [...a.adds].every((l) => b.adds.has(l) || b.main.has(l)) && [...a.cuts].every((l) => b.cuts.has(l) || !b.main.has(l)) && [...b.cuts].every((l) => a.cuts.has(l) || !a.main.has(l));
  };
  const back: Evidence['back'] = {};
  const end = looks[looks.length - 1];
  for (const [i, l] of looks.slice(0, -1).entries()) {
    const from = place(l.from);
    const to = place(end.to);
    const since = looks.slice(i).map((x) => fixes[lookKey(x)]);
    back[lookKey({ from: l.from, to: end.to })] =
      typeof from === 'string' || typeof to === 'string' || !since.every(Array.isArray) ? 'could not be placed' : [...new Set((since as string[][]).flat())].filter((f) => isBack(from.c, to.c, f));
  }
  // What landed on main after the look compared with it (CUL-3706): `base` is main as it is now.
  const mainSince: Evidence['mainSince'] = {};
  for (const sha of new Set(looks.map((l) => l.main))) {
    const c = commit(sha);
    if (!c) mainSince[sha] = 'is not a commit this clone holds, or is ambiguous';
    else if (!ok(['merge-base', '--is-ancestor', c, base])) mainSince[sha] = 'is not on main';
    else mainSince[sha] = git(['diff', '--name-only', '--no-renames', c, base]).split('\n').filter((f) => PRODUCT.test(f) && !isTest(f));
  }
  return { afterReview, fixes, mainSince, back };
}
