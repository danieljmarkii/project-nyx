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
  const ruling = s.kept === 'none' ? 'A team call: it can start without you.' : `**Yours to rule before work starts** (${s.kept}: ${s.keptWhy.join('; ')}).`;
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
    ...s.instances.map((f) => `- ${f.title}: \`${f.where.join('`, `')}\` (${f.id})`),
  ].join('\n');
}

/** The page. Sections never move and never disappear: an empty one says so. */
export function renderPage(r: Ranked, cur: Vitals, facts: RunFacts, prev?: Vitals): string {
  const all = r.stakes.length + r.fixNow.length + r.thisQuarter.length + r.dontWorry.length + r.hygiene.length + r.hygieneCut + r.unverified.length + r.refuted.length + r.carried.length;
  const lead = r.fixNow.slice(0, LEAD_CAP);
  const rest = r.fixNow.slice(LEAD_CAP);
  const parts = [
    `# Codebase checkup, ${facts.date}`,
    `_A ${facts.depth} run on \`${facts.sha}\`: ${facts.lenses.length} lenses, ${facts.agents} agents. ${all === 1 ? '1 finding was' : `${all} findings were`} read; ${r.refuted.length} refuted and ${r.rejected.length} thrown out for naming no real file, no evidence, or a rewrite. A finding marked "read from code" is a cause someone read, not a number someone measured._`,
    ...(r.regressed.length ? [section('Came back', r.regressed.map((x) => `${findingLine(x.finding)}\n  The ledger says this was fixed on ${x.entry.date}${x.entry.issue ? ` (${x.entry.issue})` : ''}.`), '')] : []),
    section('Needs your ruling: it can lose data, quiet a warning or leak', r.stakes.map(findingLine), 'Nothing found that can lose data, quiet a warning or leak.'),
    section('Fix now', [...lead.map(findingLine), ...(rest.length ? [`\nAlso worth it, ${rest.length} more:`, ...rest.map((f) => `- ${f.title} \`${f.where[0]}\` (${f.id})`)] : [])], 'Nothing clears the bar.'),
    section('Fix this quarter', r.thisQuarter.map(findingLine), 'Nothing in this band.'),
    section('Do not worry about it', r.dontWorry.map((x) => `- **${x.finding.title}.** Left alone because ${x.why}. \`${x.finding.where[0]}\` (${x.finding.id})`), 'Nothing was set aside.'),
    section('Looked bad, is fine', [...facts.held.map((h) => `- ${h}`), ...r.carried.filter((c) => c.entry.status === 'fine').map((c) => `- ${c.finding.title}: ruled fine on ${c.entry.date}. ${c.entry.note}`)], 'No lens recorded an attempt that failed. Treat that as a gap in the run, not as a clean bill.'),
    `## The numbers\n\n${vitalsTable(cur, prev)}${facts.notMeasured.length ? `\n\nNot measured this run: ${facts.notMeasured.join('; ')}.` : ''}`,
    `## Suggested issues\n\n${r.suggestions.length ? `Nothing below is filed. Reply \`file\`, \`file except 2 4\` or \`no\`.\n\n${r.suggestions.map((s, i) => suggestionBlock(s, i + 1)).join('\n\n')}` : '_No finding cleared the bar for an issue: a refuter has to reproduce it._'}`,
    section(
      'Appendix',
      [
        ...(r.hygiene.length ? [`**Tidiness nobody would feel** (${r.hygiene.length} shown${r.hygieneCut ? `, ${r.hygieneCut} more cut` : ''}):`, ...r.hygiene.map((f) => `- ${f.title} \`${f.where[0]}\` (${f.id})`)] : []),
        ...(r.unverified.length ? ['**Not checked by a refuter:**', ...r.unverified.map((f) => `- ${f.title} \`${f.where[0]}\` (${f.id})`)] : []),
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
