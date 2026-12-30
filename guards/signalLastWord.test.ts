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
// WHAT IT CANNOT SEE: which read in a file asks, or that the answer is used well. A file with
// several reads says here which one does not need to ask; each reader's own suite does the rest.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = join(__dirname, '..');
const DIRS = ['app', 'components', 'hooks', 'lib', 'store', 'widgets'];
// By name, called or handed on. Imports are left out below.
const KEPT = /\b(?:lastAnsweredSignal|readSignalCacheOrLast)\b/g;
const DIRECT = /\breadSignalCache\b/g;
const ASKS = /\blastWord\b|\bsignalThatCounts\s*\(/;
const code = (source: string) => blankComments(source).replace(/^import\b[^;]*;/gm, '');

/** Reads of the kept row, by file. All of these ask. */
const READERS: Record<string, number> = {
  'components/record/WarningStrip.tsx': 1,
  'hooks/useBehindWarnings.ts': 1, // its warnings, which the strip draws from any row
  'hooks/useRecordSummary.ts': 3, // one is `eatingWarned`, a warning, which counts in any row
  'hooks/useSignal.ts': 5, // one is the banner about another pet, which draws warnings alone
  'lib/getReadyBuild.ts': 2, // one is `signalKey`, which draws nothing: it asks whether what is held has moved
  'lib/incidentPattern.ts': 1,
  'lib/signalScreen.ts': 1,
  'lib/vetContactMoment.ts': 1,
};

/** Reads of the server's own answer, never the kept row: "no row" is null there and a failure throws,
 *  and each takes both as nothing known. A slow answer is taken as it comes, for that one read. */
const SERVER_READERS: Record<string, number> = {
  'hooks/useTrialSignalDoor.ts': 1,
  'lib/careVisitConcerns.ts': 1,
  'lib/getReadyBuild.ts': 2, // one is `askSignalAgain`, which draws nothing: what it brings is heard by every screen
};

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.(test|testutil)\.tsx?$/.test(name) ? [path] : [];
  });

const sources = DIRS.flatMap((d) => files(join(ROOT, d)))
  .map((path) => ({ file: relative(ROOT, path), source: code(readFileSync(path, 'utf8')) }))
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

it('and each file asks whether it is the server’s last word', () => {
  const silent = sources.filter(({ file, source }) => file in READERS && !ASKS.test(source)).map(({ file }) => file);
  expect(silent).toEqual([]);
});

it('every reader of the server’s own answer is one that was looked at', () => {
  expect(readsOf(sources, DIRECT)).toEqual(SERVER_READERS);
});

it('no reader takes one under another name', () => {
  const renamed = DIRS.flatMap((d) => files(join(ROOT, d))).filter((path) => /\b(?:lastAnsweredSignal|readSignalCacheOrLast|readSignalCache)\s+as\s/.test(readFileSync(path, 'utf8')));
  expect(renamed).toEqual([]);
});

it('sees a new reader, and not one named in a comment', () => {
  const scan = (source: string) => readsOf([{ file: 'x.ts', source: code(source) }], KEPT);
  expect(scan('const row = lastAnsweredSignal(petId)?.row;')).toEqual({ 'x.ts': 1 });
  expect(scan('const rows = ids.map(lastAnsweredSignal);')).toEqual({ 'x.ts': 1 });
  expect(scan("import {\n  lastAnsweredSignal,\n} from './signal';\n// lastAnsweredSignal(petId)")).toEqual({});
  expect(ASKS.test('const { row } = await readSignalCacheOrLast(petId);')).toBe(false);
});
