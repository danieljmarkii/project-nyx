// Where each review's commit sits on the branch (CUL-2994), and what the fix a second look
// read changed (CUL-3385): the git half of rule 10, for selfMerge-cli.ts. What counts as code, and
// as the same code again, is read in tokens (codeTokens.ts, CUL-3716).

import { execFileSync, spawnSync } from 'node:child_process';

import { count, hunks, isWord, merged as mergedIn, stream, tokens, unit, units, type Hunk, type Token, type Unit } from './codeTokens.ts';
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
  const binary = (c: string, f: string) => text(c, f).includes('\0');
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
    if (binary(a, f) || binary(b, f)) return blob(a, f) !== blob(b, f);
    const [x, y] = [said(a, f), said(b, f)];
    if (!x || !y || flow(a, f) === flow(b, f)) return false;
    if (!merged) return true;
    // Over a merge: what main's edits alone make of the first commit is no fix. Worked out on tokens,
    // so an edit beside the branch's own is no clash, and on lines, as git itself merged it.
    const [m, n] = [said(fork(a), f), said(fork(b), f)];
    const words = (l: Token[]) => l.map((k) => k.t);
    if (m && n && mergedIn(words(x), words(m), words(n)) === words(y).map((t) => `${t}\n`).join('')) return false;
    const byLine = tokens(mergedIn([text(a, f)], [text(fork(a), f)], [text(fork(b), f)]), f);
    return !byLine || stream(byLine) !== flow(b, f);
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
  // took out (CUL-3707). Read loud, since each finer reading was got round in review. Any one of:
  //   - a line or a statement of it, or three words or more a fix took out together, stands more often
  //     than the fix left it, wherever in the file and however its lines break, or is new in another
  //     file of the PR;
  //   - two lines are neighbours again (an order put back, or what a fix set between them gone);
  //   - two lines a fix put in the other order stand in the failed one again, whatever is between;
  //   - what a fix only added is gone, with nothing put in its place;
  //   - a line of main's that a fix put back is gone again;
  //   - the file says the same again but for comments, or cannot be read; and where main itself edited
  //     it in between, nobody can say whose line is whose, so that counts as back too.
  const back: Evidence['back'] = {};
  const end = looks[looks.length - 1];
  const failed = [...new Set([...reviewLines(body).lines.filter((l) => l.verdict !== 'PASS' && l.review === end?.review).map((l) => l.sha), ...looks.slice(0, -1).flatMap((l) => [l.from, l.to])])];
  if (looks.length > 1) {
    // How often each line stands in a file as written, its comments too: some of those are rules.
    const tallies = new Map<string, Map<string, number>>();
    const written = (c: string, f: string) => {
      const key = blob(c, f);
      if (!tallies.has(key)) tallies.set(key, text(c, f).split('\n').map((l) => l.trim()).filter((l) => /\w/.test(l)).reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>()));
      return tallies.get(key) as Map<string, number>;
    };
    const diffs = new Map<string, Hunk[]>();
    const diff = (a: string, b: string, f: string) => {
      const key = `${blob(a, f)} ${blob(b, f)} ${f}`;
      if (!diffs.has(key)) diffs.set(key, hunks(said(a, f) ?? [], said(b, f) ?? []));
      return diffs.get(key) as Hunk[];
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
      back[sha] = mine.filter((f) => later.some((c) => blob(s, f) !== blob(c, f))).filter((f) => {
        if (blob(s, f) === blob(z, f) || blob(fork(s), f) !== blob(fork(z), f)) return true;
        if ([s, ...later, z].some((c) => binary(c, f))) return false; // bytes: only the same ones are back
        if ([s, ...later, z].some((c) => !said(c, f)) || flow(s, f) === flow(z, f)) return true;
        const others = mine.filter((x) => x !== f && blob(s, x) !== blob(z, x));
        const elsewhere = (run: string) => others.some((x) => count(flow(z, x), run) > count(flow(s, x), run));
        const [was, now, main] = [written(s, f), written(z, f), written(fork(s), f)];
        const times = (m: Map<string, number>, l: string) => m.get(l) ?? 0;
        const wroteElsewhere = (l: string) => others.some((x) => times(written(z, x), l) > times(written(s, x), l));
        return later.some((c) => {
          const then = written(c, f);
          const n = (k: string, run: string) => count(flow(k, f), run);
          const cut = diff(s, c, f);
          return (
            [...was].some(([l, k]) => times(then, l) < k && (times(now, l) > times(then, l) || wroteElsewhere(l))) ||
            [...then].some(([l, k]) => k > times(was, l) && times(main, l) > times(was, l) && times(now, l) < k) ||
            takenOut(said(s, f) as Token[], cut).some((run) => n(c, run) < n(s, run) && (n(z, run) > n(c, run) || elsewhere(run))) ||
            neighbours(said(s, f) as Token[], cut).some((run) => n(c, run) < n(s, run) && n(z, run) > n(c, run)) ||
            putIn(said(c, f) as Token[], cut).some((run) => n(c, run) > n(s, run) && n(fork(s), run) > n(s, run) && n(z, run) < n(c, run)) ||
            reordered(said(s, f) as Token[], said(c, f) as Token[], said(z, f) as Token[], cut, (k, run) => count(flow([s, c, z][k], f), run)) ||
            addedAndGone(said(c, f) as Token[], said(z, f) as Token[], cut, diff(c, z, f))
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
/** Whether the change from one side reaches into the unit, or splits it. */
const meets = (u: Unit, h: Hunk, side: 'a' | 'b') => {
  const [from, to] = side === 'a' ? [h.a0, h.a1] : [h.b0, h.b1];
  return from === to ? u.a < from && from < u.b : from < u.b && u.a < to;
};

/** The lines and statements a fix took out or changed, and each stretch of three words or more it took out. */
function takenOut(was: Token[], cut: Hunk[]): string[] {
  const whole = runs(was).filter((u) => cut.some((h) => meets(u, h, 'a')));
  const parts = cut.filter((h) => words(was, h.a0, h.a1) >= 3).map((h) => unit(was, h.a0, h.a1)).filter((u) => u !== null);
  return [...new Set([...whole, ...parts].map((u) => u.run))];
}
const putIn = (then: Token[], cut: Hunk[]) => [...new Set(runs(then).filter((u) => cut.some((h) => meets(u, h, 'b'))).map((u) => u.run))];

/** Each two neighbouring lines a fix changed or parted, the file's first and last with its edge. */
function neighbours(was: Token[], cut: Hunk[]): string[] {
  const lines = units(was, 'line');
  const out = lines.slice(1).map((l, k) => unit(was, lines[k].a, l.b) as Unit).filter((u) => cut.some((h) => meets(u, h, 'a'))).map((u) => u.run);
  if (!lines.length) return out;
  return [...new Set([...out, `\n\u0002${lines[0].run}`, `${lines[lines.length - 1].run}\u0003\n`])];
}

/** Two lines or statements, each standing once throughout, that a fix turned round and the end turned back. */
function reordered(was: Token[], then: Token[], now: Token[], cut: Hunk[], times: (at: 0 | 1 | 2, run: string) => number): boolean {
  const once = (run: string) => times(0, run) === 1 && times(1, run) === 1 && times(2, run) === 1;
  const moved = runs(was).filter((u) => cut.some((h) => meets(u, h, 'a')) && once(u.run));
  if (!moved.length) return false;
  const places = (of: Token[]) => new Map(runs(of).map((u) => [u.run, u.a]));
  const [a, b, c] = [places(was), places(then), places(now)];
  const all = [...a.keys()].filter((r) => b.has(r) && c.has(r));
  const side = (m: Map<string, number>, r: string, q: string) => Math.sign((m.get(r) as number) - (m.get(q) as number));
  return moved.filter((u) => b.has(u.run) && c.has(u.run)).some((u) =>
    all.some((r) => side(a, u.run, r) && side(b, u.run, r) === -side(a, u.run, r) && side(c, u.run, r) === side(a, u.run, r) && once(r)));
}

/**
 * What a fix only added, and the end dropped with nothing in its place. Where a neighbour was
 * rewritten too, the new words are laid to the neighbours first: only more of them than the
 * neighbours lost can be the added code said another way.
 */
function addedAndGone(then: Token[], now: Token[], cut: Hunk[], on: Hunk[]): boolean {
  return cut.filter((h) => h.a0 === h.a1).some((h) => {
    const all = words(then, h.b0, h.b1);
    const inside = (x: Hunk) => words(then, Math.max(x.a0, h.b0), Math.min(x.a1, h.b1));
    const first = on.findIndex((x) => x.a0 < h.b1 && x.a1 > h.b0 && inside(x));
    if (!all || first < 0) return false;
    // The changes side by side with it: no word they both kept lies between.
    let [i, j] = [first, first];
    while (j + 1 < on.length && (on[j + 1].a0 < h.b1 || !words(then, on[j].a1, on[j + 1].a0))) j += 1;
    while (i > 0 && !words(then, on[i - 1].a1, on[i].a0)) i -= 1;
    const near = on.slice(i, j + 1);
    const total = (of: (x: Hunk) => number) => near.reduce((sum, x) => sum + of(x), 0);
    const lost = total(inside);
    return lost * 2 >= all && total((x) => words(now, x.b0, x.b1)) <= total((x) => words(then, x.a0, x.a1)) - lost;
  });
}
