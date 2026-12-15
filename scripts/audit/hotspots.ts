// /audit's reading order (CUL-3187): where the code is both big and still being changed.
//
// WHY CODE. An agent asked "which files matter" samples, and skips what looks fine
// (docs/research/2026-12-codebase-audit-methods.md §3). So the order of reading is computed
// from git, never chosen: a hotspot is change frequency times size (Tornhill), and change
// coupling is two files that keep landing in the same commit.
//
// WHAT THIS IS NOT. It is a reading order, not a verdict. Google found code metrics explain
// under 1% of the debt engineers report (same brief, §2), so nothing here becomes a finding
// by itself: a lens has to read the file and say who feels it.
//
// Blind spots, stated so they do not read as coverage:
//  - `main` is squash merged, so one commit is one PR. Coupling is "changed in the same PR",
//    and a PR over MAX_CHANGESET files is dropped from coupling (counted in `dropped`).
//  - Lines of code stand in for complexity. A long, flat table of copy scores as a hotspot.
//  - One author wrote everything, so there is no ownership or bus factor signal to compute.

export type Commit = { sha: string; date: string; files: string[] };

/** Parses `git log --no-renames --numstat --date=short --pretty=format:'--%h--%ad'`. */
export function parseNumstat(log: string): Commit[] {
  const commits: Commit[] = [];
  let cur: Commit | null = null;
  for (const line of log.split('\n')) {
    const head = /^--([0-9a-f]+)--(\d{4}-\d{2}-\d{2})$/.exec(line);
    if (head) {
      cur = { sha: head[1], date: head[2], files: [] };
      commits.push(cur);
      continue;
    }
    // `added<TAB>deleted<TAB>path`; a binary file prints `-` for both counts.
    const row = /^(?:\d+|-)\t(?:\d+|-)\t(.+)$/.exec(line);
    if (row && cur) cur.files.push(row[1]);
  }
  return commits;
}

export const isTest = (p: string) => /\.test\.(ts|tsx)$/.test(p) || /(^|\/)__mocks__\//.test(p) || p.startsWith('guards/') || p.startsWith('testUtils/');

/** The folders an owner's or a vet's experience is built from. */
export const SOURCE_ROOTS = ['app/', 'components/', 'hooks/', 'store/', 'lib/', 'constants/', 'widgets/', 'supabase/functions/'];

export const isSource = (p: string) => SOURCE_ROOTS.some((r) => p.startsWith(r)) && /\.(ts|tsx)$/.test(p) && !isTest(p) && !p.endsWith('.d.ts');

export type FileStat = { path: string; loc: number; revs: number; revsRecent: number; lastChanged: string };

const dayMs = 86_400_000;

/** Revisions per source file, all time and inside the window that ends at `now`. A file
 *  git knows but the tree no longer holds (no `loc` entry) is gone, and is left out. */
export function fileStats(commits: Commit[], loc: Record<string, number>, now: string, windowDays = 90): FileStat[] {
  const since = new Date(new Date(`${now.slice(0, 10)}T00:00:00Z`).getTime() - windowDays * dayMs).toISOString().slice(0, 10);
  const stats = new Map<string, FileStat>();
  for (const c of commits) {
    for (const f of c.files) {
      if (!isSource(f) || !(f in loc)) continue;
      const s = stats.get(f) ?? { path: f, loc: loc[f], revs: 0, revsRecent: 0, lastChanged: c.date };
      s.revs += 1;
      if (c.date >= since) s.revsRecent += 1;
      if (c.date > s.lastChanged) s.lastChanged = c.date;
      stats.set(f, s);
    }
  }
  return [...stats.values()];
}

export type Hotspot = FileStat & { score: number; rank: number };

/** A file touched fewer times than this in the window is not being worked on: its debt
 *  pays no interest, which is the strongest argument for leaving it alone (Fowler). */
export const MIN_RECENT_REVS = 3;

/** Recent revisions times lines, highest first. Ties break on the path so the order is
 *  the same on every machine. */
export function hotspots(stats: FileStat[], top = 25): Hotspot[] {
  return stats
    .filter((s) => s.revsRecent >= MIN_RECENT_REVS)
    .map((s) => ({ ...s, score: s.revsRecent * s.loc }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, top)
    .map((s, i) => ({ ...s, rank: i + 1 }));
}

export type Pair = { a: string; b: string; together: number; degree: number; crossFolder: boolean };

// code-maat's defaults (its README): ignore a file with under 5 revisions, a pair under 30%
// coupled, and a changeset over 30 files.
export const MIN_REVS = 5;
export const MIN_DEGREE = 0.3;
export const MAX_CHANGESET = 30;

const topFolder = (p: string) => p.split('/').slice(0, p.startsWith('supabase/functions/') ? 3 : 1).join('/');

/** Source files that keep changing together. `degree` is shared commits over the two
 *  files' mean revisions. A pair inside one folder is expected; a pair across folders is
 *  the one worth a lens's time, so it sorts first. Tests are left out before pairing:
 *  a file coupled to its own test is healthy. */
export function coupling(commits: Commit[], top = 20): { pairs: Pair[]; dropped: number } {
  const revs = new Map<string, number>();
  const shared = new Map<string, number>();
  let dropped = 0;
  for (const c of commits) {
    const files = [...new Set(c.files.filter(isSource))].sort();
    for (const f of files) revs.set(f, (revs.get(f) ?? 0) + 1);
    if (files.length > MAX_CHANGESET) {
      dropped += 1;
      continue;
    }
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        const k = `${files[i]}\t${files[j]}`;
        shared.set(k, (shared.get(k) ?? 0) + 1);
      }
    }
  }
  const pairs: Pair[] = [];
  for (const [k, together] of shared) {
    const [a, b] = k.split('\t');
    const ra = revs.get(a) ?? 0;
    const rb = revs.get(b) ?? 0;
    if (ra < MIN_REVS || rb < MIN_REVS) continue;
    const degree = together / ((ra + rb) / 2);
    if (degree < MIN_DEGREE) continue;
    pairs.push({ a, b, together, degree: Math.round(degree * 100) / 100, crossFolder: topFolder(a) !== topFolder(b) });
  }
  pairs.sort((x, y) => Number(y.crossFolder) - Number(x.crossFolder) || y.together - x.together || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  return { pairs: pairs.slice(0, top), dropped };
}

/** Five to eight files from one folder per reader is the size at which an agent reads
 *  every file it was given (the brief, §3). Order inside the input is kept, so the hottest
 *  files are read first; a folder's files stay together.
 *
 *  A count of files is not a size (CUL-3193). The first real pack put four files and
 *  27,206 lines in one slice and five files and 36,480 lines in another: about 2 MB of
 *  source for one reader, which no agent holds, and which it would still have reported as
 *  read. So a slice also closes at SLICE_LINES. A file longer than that sits alone, and
 *  the reader is told to map it and read it in ranges (the workflow's rule 6). */
export const SLICE_SIZE = 6;
export const SLICE_LINES = 8000;

export function slices(paths: string[], size = SLICE_SIZE, loc: Record<string, number> = {}, lines = SLICE_LINES): string[][] {
  const byFolder = new Map<string, string[]>();
  for (const p of paths) {
    const folder = p.slice(0, p.lastIndexOf('/'));
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), p]);
  }
  const weight = (ps: string[]) => ps.reduce((n, p) => n + (loc[p] ?? 0), 0);
  const fits = (a: string[], b: string[]) => a.length + b.length <= size && weight(a) + weight(b) <= lines;
  const out: string[][] = [];
  let open: string[] = [];
  for (const group of byFolder.values()) {
    const chunks: string[][] = [];
    for (const p of group) {
      const last = chunks.at(-1);
      if (last && fits(last, [p])) last.push(p);
      else chunks.push([p]);
    }
    for (const chunk of chunks) {
      // A short tail joins the open slice when both fit: fewer, fuller readers.
      if (open.length && fits(open, chunk)) open.push(...chunk);
      else {
        if (open.length) out.push(open);
        open = chunk;
      }
    }
  }
  if (open.length) out.push(open);
  return out;
}
