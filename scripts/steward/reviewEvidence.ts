// Where each review's commit sits on the branch (CUL-2994), and what the fix a second look
// read changed (CUL-3385): the git half of rule 10, for selfMerge-cli.ts. What counts as code, and
// as the same code again, is read twice: line by line, and in tokens (codeTokens.ts, CUL-3716). A
// change is a fix only when both readings see it, and code is back when either does. Each was got
// round alone: lines by a comment inside a comment or a line split in two, tokens by a guard put
// before a line that still stands whole inside the new one.

import { execFileSync, spawnSync } from 'node:child_process';

import { count, hunks, isWord, stream, tokens, unit, units, type Hunk, type Token, type Unit } from './codeTokens.ts';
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
  // What text says once its comments go, line by line. Blunt on purpose: a string that holds `//`
  // loses its end too, and wherever this is asked, a change it cannot see only holds the merge.
  const bare = (t: string, f: string) => {
    const t1 = t.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').replace(/\/\/.*$/gm, '').replace(/\{\s*\}/g, '');
    const t2 = /\.(sh|py|rb|ya?ml|toml|podspec|properties)$/.test(f) ? t1.replace(/#.*$/gm, '') : /\.sql$/.test(f) ? t1.replace(/--.*$/gm, '') : t1;
    return t2.split('\n').map((l) => l.replace(/[\s;]/g, ''));
  };
  // The whole of it in one, so a line split in two, a space or a comment is no change. Bytes that
  // are no text are told by their blob.
  const code = (c: string, f: string) => (text(c, f).includes('\0') ? blob(c, f) : bare(text(c, f), f).join(''));
  // The branch's own lines the same way: over a merge, main's edits are not the branch's fix.
  const ownCode = (c: string, f: string) => ['+', '-'].map((sign) => bare(own(c, f).split('\n').filter((l) => l.startsWith(sign) && !/^(---|\+\+\+) /.test(l)).map((l) => l.slice(1)).join('\n'), f).join('')).join('\n');

  // A source file can hold a NUL and still be text (app/food/[id].tsx does).
  const binary = (c: string, f: string) => text(c, f).includes('\0') && !/\.[cm]?[jt]sx?$/.test(f);
  // A file's tokens at a commit; null for bytes that are no text, and for code that does not parse.
  const read = new Map<string, Token[] | null>();
  const said = (c: string, f: string) => {
    const key = `${blob(c, f)} ${f}`;
    if (!read.has(key)) read.set(key, binary(c, f) ? null : tokens(text(c, f), f));
    return read.get(key) as Token[] | null;
  };
  const flow = (c: string, f: string) => once(`flow ${blob(c, f)} ${f}`, () => stream(said(c, f) ?? []));
  const fork = (c: string) => once(`fork ${c}`, () => git(['merge-base', base, c]));
  // Whether the branch changed the file's code between two commits. Bytes that are no text are told
  // by their blob; code that does not parse is no fix, since nobody can say what it changed.
  const recoded = (a: string, b: string, f: string, merged: boolean): boolean => {
    if (code(a, f) === code(b, f) || (merged && !text(b, f).includes('\0') && ownCode(a, f) === ownCode(b, f))) return false;
    if (binary(a, f) || binary(b, f)) return true;
    const [x, y] = [said(a, f), said(b, f)];
    if (!x || !y || flow(a, f) === flow(b, f)) return false;
    // Over a merge, a file main edited too is no fix: nobody can say whose change is whose, and each
    // way of working it out was got round by how a clash was settled. `back` reads it the same way.
    return !merged || blob(fork(a), f) === blob(fork(b), f);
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
      fixes[lookKey(l)] = i ? changed.filter((f) => recoded(from.c, to.c, f, merged)) : changed;
    }
  }
  // Per commit a reader failed: the files where the last look's end brings back what a later fix
  // took out (CUL-3707). Read loud, since each finer reading was got round in review: one line of
  // it is enough, once more than the fix left, wherever in the file it stands or new in another
  // file of the PR; so are two lines that are neighbours again (an order put back, or a guard a
  // fix set between them gone), a file that says the same again but for comments, and a line of
  // main's that a fix put back and the end lacks; and where main itself edited the file in between, nobody can say whose line
  // is whose, so that counts as back too. In tokens: a line or a statement of it, or three words or
  // more a fix took out together, however its lines break; two lines a fix turned round that stand in
  // the failed order again, whatever is between; what a fix added, gone with nothing in its place, or
  // moved past a line that was there before it; and a file its language's parser cannot read.
  const back: Evidence['back'] = {};
  const end = looks[looks.length - 1];
  const failed = [...new Set([...reviewLines(body).lines.filter((l) => l.verdict !== 'PASS' && l.review === end?.review).map((l) => l.sha), ...looks.slice(0, -1).flatMap((l) => [l.from, l.to])])];
  if (looks.length > 1) {
    // How often each line stands in a file, as written and bare of comments, and each pair of neighbours.
    type Tally = Map<string, number>;
    const tally = (of: string[]): Tally => of.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>());
    const times = (m: Tally, l: string) => m.get(l) ?? 0;
    // Each line by its tokens too: a comment that hides code from `bare` hides none from the parser.
    const spoken = (c: string, f: string) => units(said(c, f) ?? [], 'line').map((u) => u.run);
    const lines = (c: string, f: string) => tally([...text(c, f).split('\n').map((l) => `as written ${l.trim()}`).filter((l) => /\w/.test(l.slice(11))), ...[...bare(text(c, f), f), ...spoken(c, f)].filter((l) => /\w/.test(l))]);
    const pairs = (c: string, f: string) => {
      const all = ['', ...bare(text(c, f), f).filter(Boolean), '', ...spoken(c, f), ''];
      return tally(all.slice(1).map((l, k) => `${all[k]}\n${l}`));
    };
    const diffs = new Map<string, Hunk[]>();
    const diff = (x: string, y: string, f: string) => {
      const key = `${blob(x, f)} ${blob(y, f)} ${f}`;
      if (!diffs.has(key)) diffs.set(key, hunks(said(x, f) ?? [], said(y, f) ?? []));
      return diffs.get(key) as Hunk[];
    };
    const again = (s: string, later: string[], z: string, f: string, others: string[]): boolean => {
      const all = [s, ...later, z];
      if (all.some((c) => binary(c, f))) return false; // no text: the lines above are all there is
      if (all.some((c) => !said(c, f)) || flow(s, f) === flow(z, f)) return true;
      const everywhere = others.map((x) => flow(z, x)).join('');
      const elsewhere = (run: string) => everywhere.includes(run) && others.some((x) => count(flow(z, x), run) > count(flow(s, x), run));
      return later.some((c) => {
        const n = (k: string, run: string) => count(flow(k, f), run);
        const [was, then, now] = [s, c, z].map((k) => said(k, f) as Token[]);
        const cut = diff(s, c, f);
        // Where the fix added words: one line put in another's place, and dropped later, is no return.
        const grown = cut.filter((h) => words(then, h.b0, h.b1) > words(was, h.a0, h.a1));
        return (
          takenOut(was, cut).some((run) => n(c, run) < n(s, run) && (n(z, run) > n(c, run) || elsewhere(run))) ||
          reordered(was, then, now, cut, (k, run) => n([s, c, z][k], run)) ||
          movedPast(then, now, (k, run) => n([s, c, z][k], run)) ||
          addedAndGone(then, now, [...grown.filter((h) => h.a0 === h.a1).map((h) => [h.b0, h.b1]), ...runs(then).filter((u) => n(c, u.run) > n(s, u.run) && grown.some((h) => h.b0 < u.b && u.a < h.b1)).map((u) => [u.a, u.b])], diff(c, z, f))
        );
      });
    };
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
      // Every file the branch had changed at any of them: a fix can be the first to touch one.
      const mine = [...new Set([s, ...later, z].flatMap((c) => git(['diff', '--name-only', '--no-renames', fork(c), c]).split('\n').filter(Boolean)))];
      const elsewhere = new Map(mine.map((x) => {
        const before = lines(s, x);
        return [x, [...lines(z, x)].filter(([l, n]) => n > times(before, l)).map(([l]) => l)];
      }));
      back[sha] = mine.filter((f) => later.some((c) => blob(s, f) !== blob(c, f))).filter((f) => {
        if (code(s, f) === code(z, f) || blob(fork(s), f) !== blob(fork(z), f)) return true;
        const [was, now, main] = [lines(s, f), lines(z, f), lines(fork(s), f)];
        const newElsewhere = new Set(mine.filter((x) => x !== f).flatMap((x) => elsewhere.get(x) ?? []));
        const [met, meet] = [pairs(s, f), pairs(z, f)];
        if (again(s, later, z, f, mine.filter((x) => x !== f && blob(s, x) !== blob(z, x)))) return true;
        return later.some((c) => {
          const then = lines(c, f);
          const between = pairs(c, f);
          return (
            [...was].some(([l, n]) => times(then, l) < n && (times(now, l) > times(then, l) || newElsewhere.has(l))) ||
            [...met].some(([l, n]) => times(between, l) < n && times(meet, l) > times(between, l)) ||
            [...then].some(([l, n]) => n > times(was, l) && times(main, l) > times(was, l) && times(now, l) < n)
          );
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

const words = (of: Token[], a: number, b: number) => of.slice(a, b).filter((x) => isWord(x.t)).length;
const runs = (of: Token[]) => [...units(of, 'line'), ...units(of, 'statement')].filter((u) => words(of, u.a, u.b));
/** Whether the change reaches into the unit, or splits it. */
const meets = (u: Unit, h: Hunk) => (h.a0 === h.a1 ? u.a < h.a0 && h.a0 < u.b : h.a0 < u.b && u.a < h.a1);

/** The lines and statements a fix took out or changed, and each stretch of three words or more it took out. */
function takenOut(was: Token[], cut: Hunk[]): string[] {
  const whole = runs(was).filter((u) => cut.some((h) => meets(u, h)));
  const parts = cut.filter((h) => words(was, h.a0, h.a1) >= 3).map((h) => unit(was, h.a0, h.a1)).filter((u) => u !== null);
  return [...new Set([...whole, ...parts].map((u) => u.run))];
}

/** Two lines or statements, each standing once throughout, that a fix turned round and the end turned back. */
function reordered(was: Token[], then: Token[], now: Token[], cut: Hunk[], times: (at: 0 | 1 | 2, run: string) => number): boolean {
  const once = (run: string) => times(0, run) === 1 && times(1, run) === 1 && times(2, run) === 1;
  const moved = runs(was).filter((u) => cut.some((h) => meets(u, h)) && once(u.run));
  if (!moved.length) return false;
  const places = (of: Token[]) => new Map(runs(of).map((u) => [u.run, u.a]));
  const [a, b, c] = [places(was), places(then), places(now)];
  const all = [...a.keys()].filter((r) => b.has(r) && c.has(r));
  const side = (m: Map<string, number>, r: string, q: string) => Math.sign((m.get(r) as number) - (m.get(q) as number));
  return moved.filter((u) => b.has(u.run) && c.has(u.run)).some((u) =>
    all.some((r) => side(a, u.run, r) && side(b, u.run, r) === -side(a, u.run, r) && side(c, u.run, r) === side(a, u.run, r) && once(r)));
}

/** A line or statement a fix put in, now on the other side of one that was there before it: a check after what it checks. */
function movedPast(then: Token[], now: Token[], times: (at: 0 | 1 | 2, run: string) => number): boolean {
  const places = (of: Token[]) => new Map(runs(of).map((u) => [u.run, u.a]));
  const [b, c] = [places(then), places(now)];
  const both = [...b.keys()].filter((r) => c.has(r) && times(1, r) === 1 && times(2, r) === 1);
  const added = both.filter((r) => !times(0, r));
  const before = both.filter((r) => times(0, r));
  const side = (m: Map<string, number>, r: string, q: string) => Math.sign((m.get(r) as number) - (m.get(q) as number));
  return added.some((r) => before.some((q) => side(b, r, q) * side(c, r, q) < 0));
}

/**
 * What a fix added, as the stretches `added` of its tokens, and the end dropped with nothing in its
 * place. A whole line counts where the fix changed the line beside it too. Where a neighbour was
 * rewritten too, the new words are laid to the neighbours first: only more of them than the
 * neighbours lost can be the added code said another way, and only when they come to half its words
 * (over half, where all of it went). Fewer is a neighbour that grew: `give()` now `await give()`
 * (CUL-3722).
 */
function addedAndGone(then: Token[], now: Token[], added: number[][], on: Hunk[]): boolean {
  return added.some(([from, to]) => {
    const all = words(then, from, to);
    const inside = (x: Hunk) => words(then, Math.max(x.a0, from), Math.min(x.a1, to));
    const first = on.findIndex((x) => x.a0 < to && x.a1 > from && inside(x));
    if (!all || first < 0) return false;
    // The changes side by side with it: no word they both kept lies between.
    let [i, j] = [first, first];
    while (j + 1 < on.length && (on[j + 1].a0 < to || !words(then, on[j].a1, on[j + 1].a0))) j += 1;
    while (i > 0 && !words(then, on[i - 1].a1, on[i].a0)) i -= 1;
    const near = on.slice(i, j + 1);
    const total = (of: (x: Hunk) => number) => near.reduce((sum, x) => sum + of(x), 0);
    const lost = total(inside);
    const gain = total((x) => words(now, x.b0, x.b1)) - (total((x) => words(then, x.a0, x.a1)) - lost);
    return lost * 2 >= all && (gain * 2 < all || (lost === all && gain * 2 === all));
  });
}
