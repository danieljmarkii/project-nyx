// /audit's I/O shell (CUL-3187). The rules live in hotspots.ts, findings.ts and report.ts;
// this file reads git and the tool outputs, and prints.
//
//   node --experimental-strip-types scripts/audit/cli.ts pack <dir> [--now=YYYY-MM-DD]
//   node --experimental-strip-types scripts/audit/cli.ts rank <result.json> [<dir>]
//   node --experimental-strip-types scripts/audit/cli.ts page <ranked.json> <facts.json> <dir>
//   node --experimental-strip-types scripts/audit/cli.ts detail <ranked.json> <facts.json>
//
// pack   reads git and whatever scripts/audit/collect.sh left in <dir>, and writes
//        <dir>/pack.json and <dir>/PACK.md: the one frozen evidence pack every lens reads.
//        A tool whose output is missing is listed under notMeasured; it is never a zero.
// rank   reads the workflow's findings (an array, or `{ findings }`), the committed ledger
//        and, given <dir>, the pack's hotspot ranks and the tracked tree. Prints Ranked.
// page   prints the one page from Ranked, RunFacts (report.ts) and the pack's numbers,
//        beside the last run's numbers in scripts/audit/vitals.json.
// detail prints every finding in full under its class, then every attempt that held: the
//        file a fixing session reads, committed beside the page.
//
// It makes no network call. It writes only inside <dir>, which is a scratch folder: the
// lead commits the page, the ledger and the numbers by hand, in the run's own PR.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { fileOf, rank, rehydrate, rooted, type Edit, type Finding, type LedgerEntry, type Source } from './findings.ts';
import { coupling, fileStats, hotspots, isSource, isTest, parseNumstat, slices, SOURCE_ROOTS } from './hotspots.ts';
import { renderDetail, renderPage, suiteSeconds, vitalsTable, type RunFacts, type Vitals } from './report.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '..', '..');
const LEDGER = path.join(HERE, 'ledger.json');
const HISTORY = path.join(HERE, 'vitals.json');

const say = (s = '') => process.stdout.write(`${s}\n`);
const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null; // a tool that did not run; the caller prints it as not measured
  }
};

// Counted per file by `git grep`, so a number here is a tool's, never an agent's.
const GREPS: Record<string, string> = {
  catchBlocks: String.raw`\bcatch\b`,
  emptyCatches: String.raw`catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*\}`,
  discardedPromises: String.raw`\.catch\([[:space:]]*\([^)]*\)[[:space:]]*=>[[:space:]]*(\{[[:space:]]*\}|undefined|null)[[:space:]]*\)`,
  anyCasts: String.raw`\bas any\b`,
  consoleCalls: String.raw`console\.(log|warn|error)\(`,
  effects: String.raw`useEffect\(`,
  directSupabase: String.raw`supabase[[:space:]]*\.from\(`,
};

function grepCounts(pattern: string): Record<string, number> {
  let out = '';
  try {
    out = git('grep', '-c', '-E', pattern, '--', ...SOURCE_ROOTS);
  } catch {
    return {}; // git grep exits 1 on no match
  }
  const counts: Record<string, number> = {};
  for (const line of out.split('\n')) {
    const i = line.lastIndexOf(':');
    const file = line.slice(0, i);
    if (i > 0 && isSource(file)) counts[file] = Number(line.slice(i + 1));
  }
  return counts;
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const topOf = (o: Record<string, number>, n: number) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n);

type Knip = { files?: string[]; issues?: Record<string, unknown>[] };
type Jscpd = { statistics?: { total?: { percentage?: number } }; duplicates?: { lines: number; firstFile: { name: string }; secondFile: { name: string } }[] };
type Oxlint = { diagnostics?: { code?: string; filename?: string }[] };
type NpmAudit = { metadata?: { vulnerabilities?: { total?: number } } };
type Jest = { testResults?: { name: string; startTime?: number; endTime?: number; perfStats?: { runtime?: number } }[] };

function pack(dir: string, now: string): number {
  fs.mkdirSync(dir, { recursive: true });
  const tracked = git('ls-files').split('\n').filter(Boolean);
  const loc: Record<string, number> = {};
  let testLines = 0;
  let testFiles = 0;
  for (const f of tracked) {
    const test = /\.test\.(ts|tsx)$/.test(f);
    if (!isSource(f) && !test) continue;
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').length;
    if (isSource(f)) loc[f] = lines;
    else if (isTest(f)) {
      testLines += lines;
      testFiles += 1;
    }
  }
  const commits = parseNumstat(git('log', '--no-renames', '--numstat', '--date=short', '--pretty=format:--%h--%ad', 'HEAD', '--', ...SOURCE_ROOTS));
  const stats = fileStats(commits, loc, now);
  const hot = hotspots(stats, 25);
  const coupled = coupling(commits, 20);
  const greps = Object.fromEntries(Object.entries(GREPS).map(([k, re]) => [k, grepCounts(re)]));
  const big = topOf(loc, 1_000_000).filter(([, n]) => n > 1000);

  const knip = readJson<Knip>(path.join(dir, 'knip.json'));
  const jscpd = readJson<Jscpd>(path.join(dir, 'jscpd', 'jscpd-report.json'));
  const oxlint = readJson<Oxlint>(path.join(dir, 'oxlint.json'));
  const npmAudit = readJson<NpmAudit>(path.join(dir, 'npm-audit.json'));
  const jest = readJson<Jest>(path.join(dir, 'jest.json'));
  const ci = readJson<{ minutes: number }>(path.join(dir, 'ci.json'));
  const advisors = readJson<{ findings: number }>(path.join(dir, 'advisors.json'));
  const knipCount = (keys: string[]) => (knip?.issues ?? []).reduce((n, i) => n + keys.reduce((m, k) => m + (Array.isArray(i[k]) ? (i[k] as unknown[]).length : 0), 0), 0);
  const lint = (code: string) => (oxlint?.diagnostics ?? []).filter((d) => (d.code ?? '').includes(code)).length;

  const notMeasured = [
    ...(knip ? [] : ['unused files and exports (knip left no output)']),
    ...(jscpd ? [] : ['copied code (jscpd left no output)']),
    ...(oxlint ? [] : ['hook warnings and import cycles (oxlint left no output)']),
    ...(npmAudit ? [] : ['dependency vulnerabilities (npm audit left no output)']),
    ...(jest ? [] : ['slow tests (the suite was not timed; pass --tests to collect.sh)']),
    ...(jest && !(jest.testResults ?? []).some((t) => suiteSeconds(t) !== null) ? ['slow tests (the suite ran, and its output held no timings)'] : []),
    ...(ci ? [] : ['CI minutes (no ci.json)']),
    ...(advisors ? [] : ['Supabase advisors and query statistics (the lead writes advisors.json from the read only tools)']),
  ];

  const vitals: Vitals = {
    date: now,
    sha: git('rev-parse', '--short', 'HEAD').trim(),
    sourceLines: sum(loc),
    testLines,
    sourceFiles: Object.keys(loc).length,
    testFiles,
    filesOver1000: big.length,
    largestFile: big[0]?.[0] ?? '',
    largestLines: big[0]?.[1] ?? 0,
    migrations: tracked.filter((f) => /^supabase\/migrations\/.+\.sql$/.test(f)).length,
    dependencies: Object.keys((readJson<{ dependencies?: Record<string, string> }>(path.join(ROOT, 'package.json'))?.dependencies ?? {})).length,
    anyCasts: sum(greps.anyCasts),
    emptyCatches: sum(greps.emptyCatches),
    discardedPromises: sum(greps.discardedPromises),
    consoleCalls: sum(greps.consoleCalls),
    unusedFiles: knip ? (knip.files ?? []).filter(isSource).length : null,
    unusedExports: knip ? knipCount(['exports', 'types']) : null,
    duplicationPct: jscpd?.statistics?.total?.percentage ?? null,
    hookDependencyWarnings: oxlint ? lint('exhaustive-deps') : null,
    importCycles: oxlint ? lint('no-cycle') : null,
    productionVulnerabilities: npmAudit?.metadata?.vulnerabilities?.total ?? null,
    ciMinutes: ci?.minutes ?? null,
    advisorFindings: advisors?.findings ?? null,
  };

  // What each lens reads first. Hotspots order the reading; they do not bound it: a lens
  // may follow an import out of its slice, and says so in its evidence.
  const hotScore = (f: string) => {
    const s = stats.find((x) => x.path === f);
    return s ? s.revsRecent * s.loc : 0;
  };
  const byHeat = (files: string[], n: number) => [...files].sort((a, b) => hotScore(b) - hotScore(a) || a.localeCompare(b)).slice(0, n);
  const relScore: Record<string, number> = {};
  for (const f of Object.keys(loc).filter((p) => /^(lib|store|hooks)\//.test(p))) relScore[f] = (greps.catchBlocks[f] ?? 0) + 5 * ((greps.emptyCatches[f] ?? 0) + (greps.discardedPromises[f] ?? 0));
  const have = (fs_: string[]) => fs_.filter((f) => f in loc);
  const targets: Record<string, string[]> = {
    hot: hot.slice(0, 18).map((h) => h.path),
    rel: [...new Set([...have(['lib/sync.ts', 'lib/db.ts', 'lib/storage.ts']), ...topOf(relScore, 12).map(([f]) => f)])].slice(0, 12),
    perf: [...new Set([...have(['app/_layout.tsx', 'app/(tabs)/_layout.tsx', 'app/(tabs)/index.tsx']), ...byHeat(Object.keys(loc).filter((p) => /^(app|components)\//.test(p)), 12)])].slice(0, 12),
    data: byHeat(Object.keys(loc).filter((p) => /^supabase\/functions\/[^/]+\/index\.ts$/.test(p)), 12),
    dead: [],
    test: [],
    // No file list (CUL-3193): its first list was the twelve largest files, every one of
    // them already in `hot`, and its questions are about the instruction set, the guards
    // and the checks. The pack's large file and hotspot tables hold the crossing it needs.
    ax: [],
  };
  const sliced = Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, slices(v, undefined, loc)]));
  const slowTests = (jest?.testResults ?? [])
    .map((t) => ({ file: path.relative(ROOT, t.name), seconds: suiteSeconds(t) }))
    .filter((t): t is { file: string; seconds: number } => t.seconds !== null)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 20);
  const bigTests = tracked
    .filter((f) => /\.test\.(ts|tsx)$/.test(f))
    .map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').length] as [string, number])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);

  const out = { vitals, notMeasured, hotspots: hot, coupling: coupled, bigFiles: big, grepLeaders: Object.fromEntries(Object.entries(greps).map(([k, v]) => [k, topOf(v, 12)])), targets, slices: sliced, slowTests, bigTests, hotRank: Object.fromEntries(hot.map((h) => [h.path, h.rank])) };
  fs.writeFileSync(path.join(dir, 'pack.json'), `${JSON.stringify(out, null, 1)}\n`);

  const rel = (p: string) => p.replace(`${ROOT}/`, '');
  const md = [
    `# The evidence pack, ${now} (\`${vitals.sha}\`)`,
    'Every number here came from git or a tool. A lens may cite one as measured. A lens may not invent one: count with a command, and quote the command.',
    `## The numbers\n\n${vitalsTable(vitals)}`,
    notMeasured.length ? `## Not measured\n\n${notMeasured.map((n) => `- ${n}`).join('\n')}` : '## Not measured\n\nEvery tool ran.',
    `## Hotspots: recent changes (90 days) times lines\n\nA reading order, not a verdict.\n\n| # | File | Lines | Changes, 90 days | Changes, all time |\n|---|---|---|---|---|\n${hot.map((h) => `| ${h.rank} | \`${h.path}\` | ${h.loc} | ${h.revsRecent} | ${h.revs} |`).join('\n')}`,
    `## Files that change together\n\nOne commit on \`main\` is one PR. ${coupled.dropped} PRs over 30 source files were left out. Pairs across folders sort first.\n\n| Together | Share | Across folders | Files |\n|---|---|---|---|\n${coupled.pairs.map((p) => `| ${p.together} | ${Math.round(p.degree * 100)}% | ${p.crossFolder ? 'yes' : 'no'} | \`${p.a}\` and \`${p.b}\` |`).join('\n')}`,
    `## Source files over 1,000 lines (${big.length})\n\n${big.slice(0, 40).map(([f, n]) => `- ${n} \`${f}\``).join('\n')}${big.length > 40 ? `\n- and ${big.length - 40} more in pack.json` : ''}`,
    `## Where the patterns concentrate\n\n${Object.entries(out.grepLeaders)
      .map(([k, v]) => `**${k}** (${sum(greps[k])} in all): ${(v as [string, number][]).map(([f, n]) => `\`${f}\` ${n}`).join(', ') || 'none'}`)
      .join('\n\n')}`,
    knip ? `## Unused (knip, not triaged)\n\n${vitals.unusedFiles} source files nothing imports, ${vitals.unusedExports} exports and types nothing uses. The tool has no Deno plugin: a \`lib/\` module used only by an Edge Function reads as unused. Raw output: \`${rel(path.join(dir, 'knip.json'))}\`.\n\n${(knip.files ?? []).filter(isSource).slice(0, 40).map((f) => `- \`${f}\``).join('\n')}` : '',
    jscpd ? `## Copied code (jscpd, source only)\n\n${vitals.duplicationPct}% of source. Longest clones:\n\n${(jscpd.duplicates ?? []).sort((a, b) => b.lines - a.lines).slice(0, 12).map((d) => `- ${d.lines} lines: \`${rel(d.firstFile.name)}\` and \`${rel(d.secondFile.name)}\``).join('\n')}` : '',
    oxlint ? `## Lint (oxlint, four rules)\n\n${vitals.hookDependencyWarnings} hook dependency warnings, ${vitals.importCycles} import cycles. Raw output: \`${rel(path.join(dir, 'oxlint.json'))}\`.` : '',
    slowTests.length ? `## Slowest test suites\n\n${slowTests.map((t) => `- ${t.seconds}s \`${t.file}\``).join('\n')}` : '',
    `## Largest test files\n\n${bigTests.map(([f, n]) => `- ${n} \`${f}\``).join('\n')}`,
    `## What each lens reads first\n\n${Object.entries(sliced).map(([k, v]) => `**${k}**: ${v.length ? v.map((s, i) => `slice ${i + 1} (${s.reduce((n, f) => n + (loc[f] ?? 0), 0)} lines): ${s.map((f) => `\`${f}\` ${loc[f] ?? 0}`).join(', ')}`).join('; ') : 'no file list; this lens starts from the tool output above'}`).join('\n\n')}`,
  ].filter(Boolean);
  fs.writeFileSync(path.join(dir, 'PACK.md'), `${md.join('\n\n')}\n`);
  say(`pack: ${path.join(dir, 'PACK.md')} and pack.json`);
  say(`      ${vitals.sourceLines} source lines in ${vitals.sourceFiles} files; ${hot.length} hotspots; ${coupled.pairs.length} coupled pairs`);
  for (const n of notMeasured) say(`      not measured: ${n}`);
  return 0;
}

const [cmd, a, b, c] = process.argv.slice(2);
const flag = (name: string) => process.argv.find((x) => x.startsWith(`--${name}=`))?.split('=')[1];

function main(): number {
  if (cmd === 'pack' && a) return pack(path.resolve(a), flag('now') ?? new Date().toISOString().slice(0, 10));
  if (cmd === 'rank' && a && fs.existsSync(a)) {
    // The workflow's whole result, so the facts come from its sources (`rehydrate`). A bare
    // array or `{ findings }` still ranks as given.
    type Result = { final: { findings: Edit[] }; raw: Source[]; followups?: Source[] };
    const raw = JSON.parse(fs.readFileSync(a, 'utf8')) as Finding[] | { findings: Finding[] } | Result;
    const findings = Array.isArray(raw) ? raw : 'final' in raw ? rehydrate(raw.final.findings, [...raw.raw, ...(raw.followups ?? [])]) : raw.findings;
    const packed = b ? readJson<{ hotRank: Record<string, number>; vitals?: { date?: string } }>(path.join(b, 'pack.json')) : null;
    // The pack's rank wins over whatever a lens wrote: the order is git's, not an agent's.
    const tree = new Set(git('ls-files').split('\n'));
    // Every file's commits in the pack's window, source or not: one read of the log.
    const day = packed?.vitals?.date ?? new Date().toISOString().slice(0, 10);
    const since = new Date(new Date(`${day}T00:00:00Z`).getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
    const recent = new Map<string, number>();
    for (const c of parseNumstat(git('log', '--no-renames', '--numstat', '--date=short', '--pretty=format:--%h--%ad', `--since=${since}`, 'HEAD'))) {
      for (const file of c.files) recent.set(file, (recent.get(file) ?? 0) + 1);
    }
    for (const f of findings) {
      f.where = (f.where ?? []).map((w) => rooted(w, tree));
      const home = fileOf(f.where[0] ?? '');
      f.changeRank = packed?.hotRank[home];
      f.recentRevs = recent.get(home) ?? 0;
    }
    const ranked = rank(findings, readJson<LedgerEntry[]>(LEDGER) ?? [], tree);
    say(JSON.stringify(ranked, null, 1));
    return 0;
  }
  if (cmd === 'page' && a && b && c) {
    const packed = readJson<{ vitals: Vitals }>(path.join(c, 'pack.json'));
    const ranked = readJson<Parameters<typeof renderPage>[0]>(a);
    const facts = readJson<RunFacts>(b);
    if (!packed || !ranked || !facts) {
      say('page: could not read the ranked findings, the run facts or the pack');
      return 2;
    }
    say(renderPage(ranked, packed.vitals, facts, (readJson<Vitals[]>(HISTORY) ?? []).at(-1)));
    return 0;
  }
  if (cmd === 'detail' && a && b) {
    const ranked = readJson<Parameters<typeof renderDetail>[0]>(a);
    const facts = readJson<RunFacts>(b);
    if (!ranked || !facts) {
      say('detail: could not read the ranked findings or the run facts');
      return 2;
    }
    say(renderDetail(ranked, facts));
    return 0;
  }
  say('usage: cli.ts pack <dir> [--now=YYYY-MM-DD] | rank <result.json> [<dir>] | page <ranked.json> <facts.json> <dir> | detail <ranked.json> <facts.json>');
  return 2;
}

process.exit(main());
