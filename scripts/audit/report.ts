// /audit's page (CUL-3187): the numbers a run records, and the one page it hands the PM.
//
// The page's shape is fixed here so a run cannot hand back an exhaustive list: what gets
// acted on is one page that says fix now, fix this quarter, and do not worry about it
// (docs/research/2026-12-codebase-audit-methods.md §2). The reader is the PM, so every
// line leads with what a person meets, and the file path comes last.
//
// NO SCORE. The numbers are printed raw, each beside the last run's. Google tested 117
// code metrics against the debt engineers reported and none predicted it (the brief, §2),
// so a single health number would be a claim nothing supports.

import type { Finding, Ranked, Suggestion } from './findings.ts';
import { LEAD_CAP } from './findings.ts';

/** A null is a tool that did not run. It prints as "not measured", never as zero. */
export type Vitals = {
  date: string;
  sha: string;
  sourceLines: number;
  testLines: number;
  sourceFiles: number;
  testFiles: number;
  filesOver1000: number;
  largestFile: string;
  largestLines: number;
  migrations: number;
  dependencies: number;
  anyCasts: number;
  emptyCatches: number;
  discardedPromises: number;
  consoleCalls: number;
  unusedFiles: number | null;
  unusedExports: number | null;
  duplicationPct: number | null;
  hookDependencyWarnings: number | null;
  importCycles: number | null;
  productionVulnerabilities: number | null;
  ciMinutes: number | null;
  advisorFindings: number | null;
};

const LABELS: [keyof Vitals, string][] = [
  ['sourceLines', 'Source lines'],
  ['testLines', 'Test lines'],
  ['filesOver1000', 'Source files over 1,000 lines'],
  ['largestLines', 'Largest source file, lines'],
  ['migrations', 'Migrations'],
  ['dependencies', 'Dependencies'],
  ['anyCasts', '`as any` casts'],
  ['emptyCatches', 'Empty catch blocks'],
  ['discardedPromises', 'Promises whose failure is thrown away'],
  ['consoleCalls', 'Console calls in source'],
  ['unusedFiles', 'Files nothing imports'],
  ['unusedExports', 'Exports and types nothing uses'],
  ['duplicationPct', 'Copied code, percent of source'],
  ['hookDependencyWarnings', 'Hook dependency warnings'],
  ['importCycles', 'Import cycles'],
  ['productionVulnerabilities', 'Known vulnerabilities in shipped dependencies'],
  ['ciMinutes', 'CI, minutes per green run'],
  ['advisorFindings', 'Supabase advisor findings'],
];

/** One suite's wall time in seconds, or null when the output holds none. `jest --json`
 *  writes startTime and endTime; perfStats is only in the reporter API. Null, never zero:
 *  a suite with no timing was not measured. */
export function suiteSeconds(t: { startTime?: number; endTime?: number; perfStats?: { runtime?: number } }): number | null {
  const ms = t.perfStats?.runtime ?? (t.startTime !== undefined && t.endTime !== undefined ? t.endTime - t.startTime : undefined);
  return ms === undefined ? null : Math.round(ms / 100) / 10;
}

const num = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : String(n));

/** One row per number: this run, the last run, the change. The first run has no last. */
export function vitalsTable(cur: Vitals, prev?: Vitals): string {
  const rows = LABELS.map(([key, label]) => {
    const c = cur[key] as number | null;
    const p = prev ? (prev[key] as number | null) : null;
    const now = c === null ? 'not measured' : num(c);
    const was = prev === undefined ? '' : p === null ? 'not measured' : num(p);
    const d = c === null || p === null ? '' : c === p ? 'same' : `${c > p ? '+' : '−'}${num(Math.abs(Math.round((c - p) * 100) / 100))}`;
    return prev ? `| ${label} | ${now} | ${was} | ${d} |` : `| ${label} | ${now} |`;
  });
  const head = prev ? `| | This run | ${prev.date} | Change |\n|---|---|---|---|` : '| | This run |\n|---|---|';
  return `${head}\n${rows.join('\n')}\n\nLargest file: \`${cur.largestFile}\`.`;
}

const WHO: Record<Finding['feltBy'], string> = { owner: 'an owner', vet: 'a vet', pm: 'you, building', nobody: 'nobody' };
const BAND = ['', 'small', 'medium', 'large'];
const HOW: Record<Finding['verdict'], string> = { CONFIRMED: 'reproduced', PLAUSIBLE: 'plausible, not reproduced', UNVERIFIED: 'not checked', REFUTED: 'refuted' };

export function findingLine(f: Finding): string {
  const facts = [`felt by ${WHO[f.feltBy]}`, `${BAND[f.payoff]} payoff`, `${BAND[f.effort]} effort`, f.basis === 'measured' ? 'measured' : 'read from code', HOW[f.verdict]];
  return `- **${f.title}.** ${f.scenario.trim() || 'Nobody could say who meets this.'}\n  ${facts.join(' · ')}. Fix: ${f.fix.trim()} \`${f.where[0]}\`${f.where.length > 1 ? ` and ${f.where.length - 1} more` : ''} (${f.id})`;
}

const section = (title: string, lines: string[], empty: string) => `## ${title}\n\n${lines.length ? lines.join('\n') : `_${empty}_`}`;

const shortLine = (f: Finding) => `- ${f.title} \`${f.where[0]}\` (${f.id})`;

/** A band prints its first few in full and names the rest. CUL-3193: the first baseline had
 *  53 findings in "fix this quarter" and 249 held lines, and the page ran to 850 lines. A
 *  page nobody finishes is the exhaustive list this file exists to prevent, so only the
 *  stakes section is never capped. The detail file beside the page keeps every word. */
function capped(fs: Finding[], more: string): string[] {
  const rest = fs.slice(LEAD_CAP);
  return [...fs.slice(0, LEAD_CAP).map(findingLine), ...(rest.length ? [`\n${more}, ${rest.length} more:`, ...rest.map(shortLine)] : [])];
}

/** Findings under their class title, classes in the order the ranking met them. */
function byClass(fs: Finding[], line: (f: Finding) => string): string[] {
  const groups = new Map<string, Finding[]>();
  for (const f of fs) groups.set(f.cls, [...(groups.get(f.cls) ?? []), f]);
  return [...groups.values()].flatMap((g, i) => [`${i ? '\n' : ''}### ${g[0].clsTitle} (${g.length})\n`, ...g.map(line)]);
}

export const HELD_PER_LENS = 2;
export const HELD_CHARS = 240;

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n)).replace(/[\s,;:.]+$/, '')}…`);

/** What a lens tried to break and could not: a few per lens, clipped, the rest counted. */
export function heldLines(held: string[], detail: string): string[] {
  const seen = new Map<string, number>();
  const shown = held.filter((h) => {
    const lens = h.slice(0, Math.max(0, h.indexOf(':')));
    seen.set(lens, (seen.get(lens) ?? 0) + 1);
    return (seen.get(lens) ?? 0) <= HELD_PER_LENS;
  });
  const cut = held.length - shown.length;
  return [...shown.map((h) => `- ${clip(h, HELD_CHARS)}`), ...(cut ? [`\n${cut} more ${cut === 1 ? 'attempt' : 'attempts'} that held, each in full, in \`${detail}\`.`] : [])];
}

/** Where the run's full record lives, beside the page. */
export const detailPath = (date: string) => `docs/audits/${date.slice(0, 7)}-checkup-detail.md`;

export type RunFacts = {
  date: string;
  sha: string;
  depth: 'light' | 'full';
  lenses: string[];
  agents: number;
  /** Tools that failed or were skipped, with why. Printed, so a gap never reads as clean. */
  notMeasured: string[];
  /** A lens that returned nothing. */
  droppedLenses: string[];
  /** What a lens tried to break and could not. */
  held: string[];
};

export function suggestionBlock(s: Suggestion, n: number): string {
  const first = s.instances[0];
  // The reasons already name their kind, and a class over product code collects a dozen of
  // them: two say why, the rest repeat it (CUL-3193).
  const why = s.keptWhy.slice(0, 2).join('; ');
  const ruling = s.kept === 'none' ? 'A team call: it can start without you.' : `**Yours to rule before work starts** (${why.startsWith(`${s.kept}:`) ? why : `${s.kept}: ${why}`}).`;
  const plausible = s.instances.every((f) => f.verdict !== 'CONFIRMED') ? ' Raised on a plausible read that no one reproduced, because of what it could cost.' : '';
  return [
    `### ${n}. ${s.title}`,
    '',
    `Priority ${s.priority === 2 ? 'High' : s.priority === 3 ? 'Medium' : 'Low'} · state ${s.state} · ${s.instances.length} ${s.instances.length === 1 ? 'place' : 'places'} · class \`${s.cls}\``,
    '',
    `**TL;DR, plain English:** ${first.scenario.trim()} ${first.fix.trim()}${plausible}`,
    '',
    ruling,
    '',
    ...s.instances.map((f) => `- ${f.title}: \`${f.where[0]}\`${f.where.length > 1 ? ` and ${f.where.length - 1} more` : ''} (${f.id})`),
  ].join('\n');
}

const PRIORITY = ['', '', 'High', 'Medium', 'Low'];

/** The whole list at a glance, so `file except 2 4` can be typed from one table. */
export function suggestionIndex(ss: Suggestion[]): string {
  return ['| # | Suggested issue | Priority | Places |', '|---|---|---|---|', ...ss.map((s, i) => `| ${i + 1} | ${s.title} | ${PRIORITY[s.priority]} | ${s.instances.length} |`)].join('\n');
}

/** The page. Sections never move and never disappear: an empty one says so. */
export function renderPage(r: Ranked, cur: Vitals, facts: RunFacts, prev?: Vitals): string {
  const all = r.stakes.length + r.fixNow.length + r.thisQuarter.length + r.dontWorry.length + r.hygiene.length + r.hygieneCut + r.unverified.length + r.refuted.length + r.carried.length;
  const detail = detailPath(facts.date);
  const parts = [
    `# Codebase checkup, ${facts.date}`,
    `_A ${facts.depth} run on \`${facts.sha}\`: ${facts.lenses.length} lenses, ${facts.agents} agents. ${all === 1 ? '1 finding was' : `${all} findings were`} read; ${r.refuted.length} refuted and ${r.rejected.length} thrown out for naming no real file, no evidence, or a rewrite. A finding marked "read from code" is a cause someone read, not a number someone measured. Every finding in full, with its evidence and the refuter's proof, is in \`${detail}\`._`,
    ...(r.regressed.length ? [section('Came back', r.regressed.map((x) => `${findingLine(x.finding)}\n  The ledger says this was fixed on ${x.entry.date}${x.entry.issue ? ` (${x.entry.issue})` : ''}.`), '')] : []),
    section('Needs your ruling: it can lose data, quiet a warning or leak', byClass(r.stakes, findingLine), 'Nothing found that can lose data, quiet a warning or leak.'),
    section('Fix now', capped(r.fixNow, 'Also worth it'), 'Nothing clears the bar.'),
    section('Fix this quarter', capped(r.thisQuarter, 'Also in this band'), 'Nothing in this band.'),
    section('Do not worry about it', r.dontWorry.map((x) => `- **${x.finding.title}.** Left alone because ${x.why}. \`${x.finding.where[0]}\` (${x.finding.id})`), 'Nothing was set aside.'),
    section('Looked bad, is fine', [...heldLines(facts.held, detail), ...r.carried.filter((c) => c.entry.status === 'fine').map((c) => `- ${c.finding.title}: ruled fine on ${c.entry.date}. ${c.entry.note}`)], 'No lens recorded an attempt that failed. Treat that as a gap in the run, not as a clean bill.'),
    `## The numbers\n\n${vitalsTable(cur, prev)}${facts.notMeasured.length ? `\n\nNot measured this run: ${facts.notMeasured.join('; ')}.` : ''}`,
    `## Suggested issues\n\n${r.suggestions.length ? `Nothing below is filed. Reply \`file\`, \`file except 2 4\` or \`no\`.\n\n${suggestionIndex(r.suggestions)}\n\n${r.suggestions.map((s, i) => suggestionBlock(s, i + 1)).join('\n\n')}` : '_No finding cleared the bar for an issue: a refuter has to reproduce it._'}`,
    section(
      'Appendix',
      [
        ...(r.hygiene.length ? [`**Tidiness nobody would feel** (${r.hygiene.length} shown${r.hygieneCut ? `, ${r.hygieneCut} more cut` : ''}):`, ...r.hygiene.map(shortLine)] : []),
        ...(r.unverified.length ? ['**Not checked by a refuter:**', ...r.unverified.map(shortLine)] : []),
        ...(r.carried.filter((c) => c.entry.status !== 'fine').length ? ['**Raised before:**', ...r.carried.filter((c) => c.entry.status !== 'fine').map((c) => `- ${c.finding.title}: ${c.entry.status === 'filed' ? `filed as ${c.entry.issue}` : 'declined'} on ${c.entry.date}.`)] : []),
        ...(r.refuted.length ? ['**Refuted:**', ...r.refuted.map((f) => `- ${f.title} (${f.id}): ${f.artifact?.trim() || 'the refuter gave no artifact'}`)] : []),
        ...(r.rejected.length ? ['**Thrown out:**', ...r.rejected.map((x) => `- ${x.id}: ${x.why}`)] : []),
        ...(r.downgraded.length ? [`**Confirmed with no artifact, so read as plausible:** ${r.downgraded.join(', ')}`] : []),
        ...(facts.droppedLenses.length ? [`**Lenses that returned nothing:** ${facts.droppedLenses.join(', ')}`] : []),
      ],
      'Nothing further.',
    ),
  ];
  return `${parts.join('\n\n')}\n`;
}

const fullFinding = (f: Finding, band: string) =>
  [
    `### ${f.id} · ${f.title}`,
    '',
    `${band} · ${HOW[f.verdict]} · harm ${f.harm} · felt by ${WHO[f.feltBy]} · ${BAND[f.payoff]} payoff · ${BAND[f.effort]} effort · ${f.basis === 'measured' ? 'measured' : 'read from code'} · lens ${f.lens}${f.symbol ? ` · \`${f.symbol}\`` : ''}`,
    '',
    `**Where:** ${f.where.map((w) => `\`${w}\``).join(', ')}`,
    '',
    `**Claim:** ${f.claim?.trim() || f.title}`,
    '',
    `**Who meets it:** ${f.scenario.trim() || 'Nobody could say.'}`,
    '',
    `**Evidence:** ${f.evidence.trim()}`,
    '',
    `**The refuter's proof:** ${f.artifact?.trim() || 'none given'}`,
    ...(f.refuter_why?.trim() ? ['', `**The refuter said:** ${f.refuter_why.trim()}`] : []),
    '',
    `**Fix:** ${f.fix.trim()}${f.fixRisk ? ` Risk: ${f.fixRisk}.` : ''}`,
  ].join('\n');

/** The run's whole record: every finding in full under its class, then every attempt that
 *  held. The page is what the PM reads; this is what a fixing session reads, because the
 *  run's scratch folder dies with its container (CUL-3193). */
export function renderDetail(r: Ranked, facts: RunFacts): string {
  const bands: [string, Finding[]][] = [
    ['needs a ruling', r.stakes],
    ['fix now', r.fixNow],
    ['fix this quarter', r.thisQuarter],
    ['do not worry', r.dontWorry.map((x) => x.finding)],
    ['tidiness', [...r.hygiene, ...(r.hygieneRest ?? [])]],
    ['not checked', r.unverified],
    ['raised before', r.carried.map((c) => c.finding)],
    ['came back', r.regressed.map((x) => x.finding)],
    ['refuted', r.refuted],
  ];
  const seen = new Set<string>();
  const all = bands.flatMap(([band, fs]) => fs.filter((f) => !seen.has(f.id) && seen.add(f.id)).map((f) => ({ f, band })));
  const classes = new Map<string, { f: Finding; band: string }[]>();
  for (const x of all) classes.set(x.f.cls, [...(classes.get(x.f.cls) ?? []), x]);
  return `${[
    `# Codebase checkup, ${facts.date}: every finding in full`,
    `_The record behind \`docs/audits/${facts.date.slice(0, 7)}-checkup.md\`, on \`${facts.sha}\`: ${all.length} findings in ${classes.size} classes, then ${facts.held.length} attempts that held. Read the page first; open this for the one finding you are about to fix._`,
    ...[...classes.values()].map((c) => [`## ${c[0].f.clsTitle} (${c.length})\n\nClass \`${c[0].f.cls}\``, ...c.map((x) => fullFinding(x.f, x.band))].join('\n\n')),
    section('Tried to break, and it held', facts.held.map((h) => `- ${h}`), 'No lens recorded an attempt that failed.'),
  ].join('\n\n')}\n`;
}
