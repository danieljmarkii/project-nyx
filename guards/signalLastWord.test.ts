import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { blankComments } from './blankComments';

// ─────────────────────────────────────────────────────────────────────────────
// Every reader of a pet's kept Signal asks whether it is the server's last word (CUL-3528).
//
// `lib/signal.ts` keeps the last row this phone read. After "no row", or a read that failed, a calm
// line in it may be old and may hide a warning nobody here has read. Three reviews of CUL-3490 each
// found another screen that drew one, so the rule is one question (`lastWord`, or
// `signalThatCounts`, which asks it), and this counts who reads and fails when somebody new does.
//
// A file here is one somebody has looked at: its number of reads, and whether it asks. A new file,
// or one more read in a known one, reds until it is written down.
//
// WHAT IT CANNOT SEE: that the answer is used well. Each reader's own suite does that.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = join(__dirname, '..');
const DIRS = ['app', 'components', 'hooks', 'lib', 'store', 'widgets'];
const KEPT = /\b(?:lastAnsweredSignal|readSignalCacheOrLast)\s*\(/g;
const DIRECT = /\breadSignalCache\s*\(/g;
const ASKS = /\blastWord\b|\bsignalThatCounts\s*\(/;

/** Reads of the kept row, by file. All of these ask. */
const READERS: Record<string, number> = {
  'components/record/WarningStrip.tsx': 1,
  'hooks/useRecordSummary.ts': 3, // one is `eatingWarned`, a warning, which counts in any row
  'hooks/useSignal.ts': 5, // one is the banner about another pet, which draws warnings alone
  'lib/incidentPattern.ts': 1,
  'lib/signalScreen.ts': 1,
  'lib/vetContactMoment.ts': 1,
};

/** Reads of the server's own answer, never the kept row: "no row" is null there, and a read that
 *  fails throws, so each already takes both as nothing known. */
const SERVER_READERS: Record<string, number> = {
  'hooks/useTrialSignalDoor.ts': 1,
  'lib/careVisitConcerns.ts': 1,
  'lib/getReadyBuild.ts': 1,
};

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.(test|testutil)\.tsx?$/.test(name) ? [path] : [];
  });

const sources = DIRS.flatMap((d) => files(join(ROOT, d)))
  .map((path) => ({ file: relative(ROOT, path), source: blankComments(readFileSync(path, 'utf8')) }))
  .filter(({ file }) => file !== 'lib/signal.ts');

function readsOf(scanned: { file: string; source: string }[], pattern: RegExp): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { file, source } of scanned) {
    const n = [...source.matchAll(pattern)].length;
    if (n > 0) out[file] = n;
  }
  return out;
}

it('every reader of the kept Signal is one that was looked at', () => {
  expect(readsOf(sources, KEPT)).toEqual(READERS);
});

it('and each asks whether it is the server’s last word', () => {
  const silent = sources.filter(({ file, source }) => file in READERS && !ASKS.test(source)).map(({ file }) => file);
  expect(silent).toEqual([]);
});

it('every reader of the server’s own answer is one that was looked at', () => {
  expect(readsOf(sources, DIRECT)).toEqual(SERVER_READERS);
});

it('no reader takes one under another name', () => {
  const renamed = sources.filter(({ source }) => /\b(?:lastAnsweredSignal|readSignalCacheOrLast|readSignalCache)\s+as\s/.test(source)).map(({ file }) => file);
  expect(renamed).toEqual([]);
});

it('sees a new reader, and not one named in a comment', () => {
  const scan = (source: string) => readsOf([{ file: 'x.ts', source: blankComments(source) }], KEPT);
  expect(scan('const row = lastAnsweredSignal(petId)?.row;')).toEqual({ 'x.ts': 1 });
  expect(scan('// lastAnsweredSignal(petId)')).toEqual({});
});
