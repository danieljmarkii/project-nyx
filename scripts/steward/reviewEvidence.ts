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

  // Each file at each commit is read from git once.
  const kept = new Map<string, string>();
  const once = (key: string, get: () => string) => {
    if (!kept.has(key)) kept.set(key, get());
    return kept.get(key) as string;
  };
  const blob = (c: string, f: string) => once(`blob ${c} ${f}`, () => git(['ls-tree', c, '--', f]));
  const text = (c: string, f: string) => once(`text ${c} ${f}`, () => /^\d+ blob /.test(blob(c, f)) ? execFileSync('git', ['show', `${c}:${f}`], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }) : '');
  // What a file says once its comments, blank lines and indents are gone: a comment is no fix.
  const code = (c: string, f: string) => {
    const t = text(c, f);
    if (!/\.(m?[jt]sx?|cjs)$/.test(f)) return blob(c, f);
    return t.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '').trim()).filter(Boolean).join('\n');
  };

  const fixes: Evidence['fixes'] = {};
  for (const [i, l] of looks.entries()) {
    const from = place(l.from);
    const to = place(l.to);
    if (typeof from === 'string') fixes[lookKey(l)] = `starts at ${l.from}, which ${from}`;
    else if (typeof to === 'string') fixes[lookKey(l)] = `ends at ${l.to}, which ${to}`;
    else if (!ok(['merge-base', '--is-ancestor', from.c, to.c])) fixes[lookKey(l)] = 'runs backwards: its end does not come after its start';
    else {
      // With no merge between the two, every change is the branch's own, a moved line included.
      const merged = git(['rev-list', '--merges', '--first-parent', `${from.c}..${to.c}`]) !== '';
      const changed = moved(from.c, to.c).filter((f) => !merged || own(from.c, f) !== own(to.c, f));
      // A round (CUL-3707) takes a change of code; the first look reads as it always did.
      fixes[lookKey(l)] = i ? changed.filter((f) => code(from.c, f) !== code(to.c, f)) : changed;
    }
  }
  // Per commit a reader failed: the files where the last look's end brings back what a later fix
  // took out (CUL-3707). Read loud, since each finer reading was got round in review: one line of
  // it is enough, wherever in the file it stands, or as a new line in another file of the PR; so
  // is a file that says the same again but for comments, and a line of main's that a fix put back
  // and the end lacks; and where main itself edited the file in between, nobody can say whose line
  // is whose, so that counts as back too.
  const back: Evidence['back'] = {};
  const end = looks[looks.length - 1];
  const failed = [...new Set([...reviewLines(body).lines.filter((l) => l.verdict !== 'PASS' && l.review === end?.review).map((l) => l.sha), ...looks.slice(0, -1).flatMap((l) => [l.from, l.to])])];
  if (looks.length > 1) {
    const lines = (t: string) => new Set(t.split('\n').map((l) => l.trim()).filter((l) => /\w/.test(l)));
    const at = failed.map((sha) => ({ sha, c: place(sha) }));
    const to = place(end.to);
    for (const { sha, c: from } of at) {
      if (typeof from === 'string' || typeof to === 'string' || at.some((x) => typeof x.c === 'string')) {
        back[sha] = 'could not be placed';
        continue;
      }
      const s = from.c;
      const z = to.c;
      const later = [...new Set(at.map((x) => (x.c as { c: string }).c))].filter((c) => c !== s && ok(['merge-base', '--is-ancestor', s, c]));
      const fork = (c: string) => git(['merge-base', base, c]);
      // Every file the branch had changed at any of them: a fix can be the first to touch one.
      const mine = [...new Set([s, ...later, z].flatMap((c) => git(['diff', '--name-only', '--no-renames', fork(c), c]).split('\n').filter(Boolean)))];
      const elsewhere = new Map(mine.map((x) => {
        const before = lines(text(s, x));
        return [x, [...lines(text(z, x))].filter((l) => !before.has(l))];
      }));
      back[sha] = mine.filter((f) => later.some((c) => blob(s, f) !== blob(c, f))).filter((f) => {
        if (code(s, f) === code(z, f) || blob(fork(s), f) !== blob(fork(z), f)) return true;
        const [was, now, main] = [lines(text(s, f)), new Set([...lines(text(z, f)), ...mine.filter((x) => x !== f).flatMap((x) => elsewhere.get(x) ?? [])]), lines(text(fork(s), f))];
        return later.some((c) => {
          const then = lines(text(c, f));
          return [...was].some((l) => !then.has(l) && now.has(l)) || [...then].some((l) => !was.has(l) && main.has(l) && !now.has(l));
        });
      });
    }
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
