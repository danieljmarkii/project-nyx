// /landscape's I/O shell (CUL-3346). The rules live in snapshot.ts, features.ts, run.ts
// and render.ts; this file reads the committed files, writes the run's folder and prints.
//
//   NODE_USE_ENV_PROXY=1 node --experimental-strip-types scripts/competitive/landscape-cli.ts measure <dir> [--since <date>] [--no-terms]
//   node --experimental-strip-types scripts/competitive/landscape-cli.ts codes <dir> <codes.json>
//   node --experimental-strip-types scripts/competitive/landscape-cli.ts grade
//   node --experimental-strip-types scripts/competitive/landscape-cli.ts check <run.json>
//   node --experimental-strip-types scripts/competitive/landscape-cli.ts print <run.json> <dir>
//
// measure  takes a snapshot of the watchlist and writes, in <dir>: snapshot.json, MEASURED.md
//          (what moved, rivals we may have missed, the last cards graded), changed.md (the
//          lines each rewritten listing dropped and added, and new release notes), and
//          read/ (the codebook and the listings that need reading). It compares with the newest
//          snapshot before today, or with --since: a full run looks back to the last full run,
//          not to the last monthly check.
// codes    joins the reader's codes back to the apps, writes <dir>/coding.json and
//          prints the counts, what changed since the last coding and where a text search disagrees.
// grade    prints the ledger's grade. check lists what stops a run from being printed.
// print    writes <dir>/index.html (the page) and the brief at the path the run names.
//
// It writes only in <dir>, except the brief. The lead commits snapshot.json, coding.json,
// the run and the ledger by hand, in the run's own PR.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { batches, CODEBOOK, codingMoves, CODING_RULE, codingText, crossCheck, joinCodes, listingText, readPack, tally, type Coding, type ReadCode, type ReadPack } from './features.ts';
import { renderBrief, renderPage, type Facts } from './render.ts';
import { checkLedger, checkRun, grade, gradeLine, type LedgerEntry, type Run } from './run.ts';
import { HERE, readWatchlist, takeSnapshot, WATCHLIST } from './snapshot-cli.ts';
import { drift, driftLine, readSnapshot, rewritten, strangers, type Snapshot, type WatchedApp } from './snapshot.ts';

const ROOT = path.resolve(HERE, '..', '..');
const SNAPSHOTS = path.join(HERE, 'snapshots');
const FEATURES = path.join(HERE, 'features');
const LEDGER = path.join(HERE, 'ledger.json');

const say = (s = '') => process.stdout.write(`${s}\n`);
const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;
const writeJson = (file: string, v: unknown) => fs.writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`);
const today = () => new Date().toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

/** The newest dated file in a folder, on or before `max`. */
function newest(dir: string, max = '9999-99-99'): string | null {
  const names = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) <= max).sort();
  return names.length === 0 ? null : path.join(dir, names[names.length - 1]);
}
const loadSnapshot = (file: string, watched: WatchedApp[]) => readSnapshot(readJson<unknown>(file), watched);
const loadLedger = () => (fs.existsSync(LEDGER) ? readJson<LedgerEntry[]>(LEDGER) : []);

async function measure(dir: string, withTerms: boolean, since: string | null): Promise<void> {
  if (since !== null && !fs.existsSync(path.join(SNAPSHOTS, `${since}.json`))) throw new Error(`no snapshot dated ${since} in ${SNAPSHOTS}`);
  const list = readWatchlist(WATCHLIST);
  fs.mkdirSync(path.join(dir, 'read'), { recursive: true });
  const next = await takeSnapshot(list, withTerms);
  writeJson(path.join(dir, 'snapshot.json'), next);

  // Today's own snapshot, once committed, is not the one to compare with.
  const prevFile = since === null ? newest(SNAPSHOTS, yesterday()) : path.join(SNAPSHOTS, `${since}.json`);
  const lines = [`# Measured ${today()}`, '', gradeLine(grade(loadLedger(), today())), ...grade(loadLedger(), today()).due.map((d) => `- ${d}`), ''];
  const changed = ['# What the changed listings say now', ''];
  if (prevFile !== null) {
    const prev = loadSnapshot(prevFile, list.apps);
    const d = drift(prev, next);
    lines.push('## What moved', '', driftLine(d, path.basename(prevFile, '.json')), '');
    for (const m of d.moves) if (m.weight === 'news') lines.push(`- **${m.name}** (${m.id}): ${m.text}`);
    lines.push('', `Rewritten listings and release notes: ${path.join(dir, 'changed.md')}.`, '');
    for (const id of new Set(d.moves.filter((m) => m.weight !== 'news').map((m) => m.id))) {
      const [a, b] = [prev.apps[id], next.apps[id]];
      if (!a || !b) continue;
      changed.push(`## ${next.names[id]} (${id}), ${b.ratings} ratings`);
      if (a.description !== b.description) {
        const w = rewritten(a.description, b.description);
        changed.push('Dropped:', ...w.out.map((l) => `- ${l}`), 'Added:', ...w.in.map((l) => `- ${l}`));
      }
      if (a.version !== b.version) changed.push(`Release notes, v${b.version}, ${b.updated}: ${b.releaseNotes.replace(/\s+/g, ' ').slice(0, 900) || 'none'}`);
      changed.push('');
    }
  }
  const missed = strangers(next, list.apps.map((a) => a.id));
  if (withTerms) lines.push('## On two or more of our searches, not on the watchlist', '', ...missed.slice(0, 25).map((s) => `- ${s.name} (${s.id}): ${s.terms.join(', ')}`), '');

  const lastCoding = newest(FEATURES);
  const pack = readPack(next, list.apps, lastCoding === null ? null : readJson<Coding>(lastCoding));
  writeJson(path.join(dir, 'pack.json'), pack);
  fs.writeFileSync(path.join(dir, 'read', 'codebook.md'), `${CODING_RULE}\n\n${Object.entries(CODEBOOK).map(([k, v]) => `${k}: ${v}`).join('\n')}\n`);
  const parts = batches(pack.toRead);
  parts.forEach((part, i) => fs.writeFileSync(path.join(dir, 'read', `listings-${i + 1}.txt`), part.map((e) => `===== LISTING ${e.n} =====\n${e.text}\n`).join('\n')));
  lines.push('## Feature counts', '', `${pack.toRead.length} listings need reading, in ${parts.length} ${parts.length === 1 ? 'file' : 'files'} under ${path.join(dir, 'read')}. ${pack.carried.length} are unchanged and carried.`, '');

  fs.writeFileSync(path.join(dir, 'MEASURED.md'), lines.join('\n'));
  fs.writeFileSync(path.join(dir, 'changed.md'), changed.join('\n'));
  say(lines.join('\n'));
}

function codes(dir: string, file: string): void {
  const list = readWatchlist(WATCHLIST);
  const coding = joinCodes(readJson<ReadCode[]>(file), readJson<ReadPack>(path.join(dir, 'pack.json')), today());
  // One app to a line, so the next run's diff reads as apps and not as brackets.
  fs.writeFileSync(path.join(dir, 'coding.json'), codingText(coding));
  const t = tally(coding, list.apps.filter((a) => a.core).map((a) => a.id));
  say(`feature\tall ${t.apps}\trated ${t.rated}\tnewest ${t.fresh}${t.core > 0 ? `\tcore ${t.core}` : ''}`);
  for (const r of t.rows) say(`${r.feature}\t${r.all}\t${r.rated}\t${r.fresh}${t.core > 0 ? `\t${r.core}` : ''}`);
  const last = newest(FEATURES);
  const moves = last === null ? null : codingMoves(readJson<Coding>(last), coding);
  say(moves === null ? '\nThe codebook changed: no comparison with the last coding.' : `\nSince the last coding: ${moves.length === 0 ? 'nothing' : ''}`);
  for (const m of moves ?? []) say(`${m.feature}: ${m.gained.length > 0 ? `gained by ${m.gained.join(', ')}. ` : ''}${m.lost.length > 0 ? `dropped by ${m.lost.join(', ')}.` : ''}`);
  const snap = readJson<Snapshot>(path.join(dir, 'snapshot.json'));
  say('\nWhere a text search and the reader part, worst first:');
  for (const d of crossCheck(coding, (id) => (snap.apps[id] ? listingText(snap.apps[id]) : null)).filter((x) => x.agreePct < 90)) say(`${d.feature}\t${d.agreePct}% agree\ttext only: ${d.textOnly.join(', ') || 'none'}\treader only: ${d.readerOnly.join(', ') || 'none'}`);
}

/** The run, with the counts and the diff it stands on. `coding` and `since` name committed files by date. */
function load(file: string): { run: Run; facts: Facts; ledger: LedgerEntry[] } {
  const run = readJson<Run>(file);
  const watched = readWatchlist(WATCHLIST).apps;
  const ledger = loadLedger();
  const tallies = tally(readJson<Coding>(path.join(FEATURES, `${run.coding}.json`)), watched.filter((a) => a.core).map((a) => a.id));
  const at = (date: string) => loadSnapshot(path.join(SNAPSHOTS, `${date}.json`), watched);
  const moved = run.since === null ? null : drift(at(run.since), at(run.date));
  // The page grades the cards that came before it, never its own.
  return { run, facts: { tallies, drift: moved, grade: grade(ledger.filter((e) => e.run < run.date), run.date) }, ledger };
}

function check(file: string): boolean {
  const { run, facts, ledger } = load(file);
  const bad = checkRun(run, { tallies: facts.tallies, ledger, exists: (p) => fs.existsSync(path.join(ROOT, p)) });
  const missing = run.cards.filter((c) => !ledger.some((e) => e.id === c.id && e.run === run.date)).map((c) => `${c.id}: not in ledger.json, so the next run cannot grade it`);
  const all = [...bad, ...missing, ...checkLedger(ledger)];
  for (const b of all) say(b);
  say(all.length === 0 ? `ready to print: ${run.cards.length} cards, ${run.calls.length} calls` : `${all.length} to fix`);
  return all.length === 0;
}

async function main(argv: string[]): Promise<void> {
  const [cmd, a, b] = argv;
  if (cmd === 'measure' && a !== undefined) {
    const at = argv.indexOf('--since');
    if (at !== -1 && argv[at + 1] === undefined) throw new Error('--since needs a date');
    return measure(a, !argv.includes('--no-terms'), at === -1 ? null : argv[at + 1]);
  }
  if (cmd === 'codes' && a !== undefined && b !== undefined) return codes(a, b);
  if (cmd === 'grade') {
    const g = grade(loadLedger(), today());
    say([gradeLine(g), ...g.due].join('\n'));
    return;
  }
  if (cmd === 'check' && a !== undefined) {
    if (!check(a)) process.exitCode = 1;
    return;
  }
  if (cmd === 'print' && a !== undefined && b !== undefined) {
    if (!check(a)) {
      process.exitCode = 1;
      return;
    }
    const { run, facts } = load(a);
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'index.html'), renderPage(run, facts, fs.readFileSync(path.join(HERE, 'page.css'), 'utf8')));
    fs.writeFileSync(path.join(ROOT, run.brief), renderBrief(run, facts));
    say(`${path.join(b, 'index.html')}\n${run.brief}`);
    return;
  }
  throw new Error('usage: landscape-cli.ts measure|codes|grade|check|print (see the header comment)');
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
