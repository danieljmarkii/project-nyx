// /audit's rules for a finding (CUL-3187): what one must carry, how the page orders them,
// what the ledger remembers, and which become suggested issues.
//
// WHY CODE. Each rule answers a failure the research recorded for agent run audits
// (docs/research/2026-12-codebase-audit-methods.md §3), and a rule held in prose fires
// approximately never (workflow retro 2, L2):
//  - invented facts            -> a finding names file:line in a file the tree holds, or it is rejected
//  - a verifier that agrees    -> CONFIRMED needs the refuter's tool artifact, or it reads PLAUSIBLE
//  - rewrite recommendations   -> rejected; the fix is the smallest change
//  - an exhaustive list        -> one page: at most LEAD_CAP lead, tidiness is capped, the cut is counted
//  - the same noise next run   -> the ledger carries what was ruled fine, declined or filed
//
// THE ORDER is the PM's ruling of 2026-12-14: payoff over effort, no audience ranked first.
// One house rule sits above it: a finding that can lose data, quiet a warning or leak leads
// whatever its ratio (the /dispatch sort, CUL-1858 D1), and is the PM's to rule (the kept list).

import { keptOf, type Kept } from '../kept/kept.ts';
import { isSource, MIN_RECENT_REVS } from './hotspots.ts';

export type Verdict = 'CONFIRMED' | 'PLAUSIBLE' | 'REFUTED' | 'UNVERIFIED';
export type Harm = 'none' | 'data-loss' | 'quiet-warning' | 'leak';
export type FeltBy = 'owner' | 'vet' | 'pm' | 'nobody';
export type Band = 1 | 2 | 3;

export type Finding = {
  id: string;
  lens: string;
  /** The class, as a slug shared by every instance (`swallowed-sync-error`), and in plain words. */
  cls: string;
  clsTitle: string;
  title: string;
  /** `path:line`, at least one. The first entry is the finding's home. */
  where: string[];
  symbol?: string;
  /** What the reader said is wrong, in its own words: the sentence the refuter was handed. */
  claim?: string;
  /** One sentence a person would say: who meets this, doing what, and what they see. */
  scenario: string;
  feltBy: FeltBy;
  harm: Harm;
  payoff: Band;
  effort: Band;
  /** `measured`: a tool or a production number says so. `read`: an agent read the code. */
  basis: 'measured' | 'read';
  evidence: string;
  fix: string;
  fixRisk: 'low' | 'medium' | 'high';
  verdict: Verdict;
  /** The refuter's command and its output. CONFIRMED without one reads PLAUSIBLE. */
  artifact?: string;
  /** The refuter's own words on what held and what the reader got wrong. The claim above
   *  stays as the reader wrote it, so a correction lives here (CUL-3193: 26 of 192). */
  refuter_why?: string;
  /** The home file's hotspot rank (1 is the most changed), among the pack's top hotspots. */
  changeRank?: number;
  /** Commits to the home file in the pack's window. The rank above names only the top 25
   *  of some 970 source files, and its absence read as "nobody is changing this file" for
   *  the other 945 (CUL-3193: a file with 20 commits in 90 days was called quiet). */
  recentRevs?: number;
};

const WHERE = /^([^\s:]+):(\d+)/;
export const fileOf = (where: string) => WHERE.exec(where)?.[1] ?? '';
// A rewrite is of code. The first run (CUL-3193) lost four sound findings to the bare word:
// a stale comment to rewrite, access rules to rewrite in a newer form, and a table of
// sentence rewrites named as a noun.
const UNIT = '(file|module|function|class|component|engine|screen|service|system|layer|codebase|app|pipeline|store|hook|queue|renderer|handler)';
const REWRITE = new RegExp(`\\b(rewrit(e|ing|ten)|rebuild(ing)?|reimplement(ing)?)\\s+(\\w+\\s+){0,3}?${UNIT}\\b|\\bfrom scratch\\b|\\bstart over\\b`, 'i');

/** A reader that names the absolute path it opened names a real file, which the tree lists
 *  by its tail. Unrooted, the first run rejected 27 of 177 findings as invented, ten of
 *  them harm (CUL-3193). The longest tail the tree holds wins; none leaves it as written. */
export function rooted(where: string, knownFiles: Set<string>): string {
  const file = fileOf(where);
  if (!file.startsWith('/') || knownFiles.has(file)) return where;
  const parts = file.split('/');
  for (let i = 1; i < parts.length; i++) {
    const tail = parts.slice(i).join('/');
    if (knownFiles.has(tail)) return tail + where.slice(file.length);
  }
  return where;
}
const isBand = (n: unknown): n is Band => n === 1 || n === 2 || n === 3;

export type Rejected = { id: string; why: string };

/** Drops what cannot stand, and downgrades a confirmation nothing backs. `knownFiles` is
 *  the tracked tree (`git ls-files`); pass it, or an invented path passes unseen. */
export function validate(findings: Finding[], knownFiles?: Set<string>): { ok: Finding[]; rejected: Rejected[]; downgraded: string[] } {
  const ok: Finding[] = [];
  const rejected: Rejected[] = [];
  const downgraded: string[] = [];
  for (const raw of findings) {
    const f = { ...raw, where: (raw.where ?? []).map((w) => (knownFiles ? rooted(w, knownFiles) : w)) };
    const files = f.where.map(fileOf);
    const missing = files.find((p) => p && knownFiles && !knownFiles.has(p));
    if (!files.length || files.some((p) => !p)) rejected.push({ id: f.id, why: 'names no file and line' });
    else if (missing) rejected.push({ id: f.id, why: `names a file the tree does not hold: ${missing}` });
    else if (!isBand(f.payoff) || !isBand(f.effort)) rejected.push({ id: f.id, why: 'payoff and effort are each 1, 2 or 3' });
    else if (REWRITE.test(f.fix)) rejected.push({ id: f.id, why: 'recommends a rewrite; name the smallest change' });
    else if (!f.evidence.trim()) rejected.push({ id: f.id, why: 'carries no evidence' });
    else {
      if (f.verdict === 'CONFIRMED' && !f.artifact?.trim()) {
        f.verdict = 'PLAUSIBLE';
        downgraded.push(f.id);
      }
      // No one can say who meets it: it is tidiness, whatever the lens called it.
      if (!f.scenario.trim()) f.feltBy = 'nobody';
      ok.push(f);
    }
  }
  return { ok, rejected, downgraded };
}

// ── The synthesis is an editor, the sources are the record ─────────────────────────

/** What the synthesis may write about a finding: its class, its plain words, its bands. */
export type Edit = Partial<Finding> & { id: string; merged_from?: string[] };
/** A reader's finding with its refuter's verdict: no class yet. */
export type Source = Omit<Finding, 'cls' | 'clsTitle'> & { cls?: string; clsTitle?: string };

const STRENGTH: Verdict[] = ['CONFIRMED', 'PLAUSIBLE', 'UNVERIFIED', 'REFUTED'];

/** Joins the synthesis back to what the readers and refuters returned. The first run
 *  (CUL-3193) had one agent copy 177 findings through its own output: all 177 lost their
 *  symbol and evidence, 170 lost places, and 57 then shared a ledger fingerprint. So the
 *  facts (where, symbol, claim, evidence, artifact, verdict, basis, harm, lens) come from
 *  the sources, and only class, title, scenario, fix and the two bands from the edit. A
 *  source no edit names is carried through unclassed: the synthesis can never drop one. */
export function rehydrate(edits: Edit[], sources: Source[]): Finding[] {
  const byId = new Map(sources.map((f) => [f.id, f]));
  const used = new Set<string>();
  const out: Finding[] = [];
  for (const e of edits) {
    const src = [...new Set([e.id, ...(e.merged_from ?? [])])].map((id) => byId.get(id)).filter((f): f is Source => !!f);
    if (!src.length) {
      // No source: the synthesis invented it, or the run kept no raw findings. It stands or
      // falls on what it carries, under validate.
      out.push(e as Finding);
      continue;
    }
    for (const f of src) used.add(f.id);
    // The strongest verdict leads a merge, and its artifact is the one that confirmed it.
    const lead = [...src].sort((a, b) => STRENGTH.indexOf(a.verdict) - STRENGTH.indexOf(b.verdict))[0];
    out.push({
      ...lead,
      id: e.id,
      where: [...new Set([...lead.where, ...src.flatMap((f) => f.where)])],
      harm: lead.harm !== 'none' ? lead.harm : (src.find((f) => f.harm !== 'none')?.harm ?? 'none'),
      cls: e.cls ?? lead.cls ?? 'unclassed',
      clsTitle: e.clsTitle ?? lead.clsTitle ?? 'Not yet classed',
      title: e.title ?? lead.title,
      scenario: e.scenario ?? lead.scenario,
      fix: e.fix ?? lead.fix,
      payoff: e.payoff ?? lead.payoff,
      effort: e.effort ?? lead.effort,
    });
  }
  for (const f of sources) if (!used.has(f.id)) out.push({ ...f, cls: f.cls ?? 'unclassed', clsTitle: f.clsTitle ?? 'Not yet classed' });
  return out;
}

// ── The ledger ───────────────────────────────────────────────────────────────────

export type LedgerStatus = 'fine' | 'wontfix' | 'filed' | 'fixed';
export type LedgerEntry = { fp: string; status: LedgerStatus; issue?: string; note: string; date: string };

/** Class, home file and symbol. Line numbers move with every edit, so they stay out.
 *  Blind spot: a renamed file is a new fingerprint, and its old ruling does not follow. */
export const fingerprint = (f: Pick<Finding, 'cls' | 'where' | 'symbol'>) => `${f.cls}|${fileOf(f.where[0] ?? '')}|${f.symbol ?? ''}`;

// ── The order ────────────────────────────────────────────────────────────────────

export const LEAD_CAP = 5;
export const HYGIENE_CAP = 10;

const ratio = (f: Finding) => f.payoff / f.effort;
const VERDICT_ORDER: Verdict[] = ['CONFIRMED', 'PLAUSIBLE', 'UNVERIFIED', 'REFUTED'];

/** Payoff over effort; then what was reproduced over what was read; then the file being
 *  changed most. The id is last so the order is the same on every run. */
export function compare(a: Finding, b: Finding): number {
  return (
    ratio(b) - ratio(a) ||
    VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict) ||
    Number(b.basis === 'measured') - Number(a.basis === 'measured') ||
    (a.changeRank ?? Infinity) - (b.changeRank ?? Infinity) ||
    a.id.localeCompare(b.id)
  );
}

export type Suggestion = {
  cls: string;
  title: string;
  section: 'stakes' | 'fixNow' | 'thisQuarter';
  instances: Finding[];
  /** Linear's priority: 2 High, 3 Medium, 4 Low. */
  priority: 2 | 3 | 4;
  state: 'Todo' | 'Backlog';
  kept: Kept;
  keptWhy: string[];
};

export type Ranked = {
  /** Can lose data, quiet a warning or leak. Leads the page; never capped; the PM rules each. */
  stakes: Finding[];
  fixNow: Finding[];
  thisQuarter: Finding[];
  dontWorry: { finding: Finding; why: string }[];
  hygiene: Finding[];
  hygieneCut: number;
  /** The tidiness the cap cut from the page. The detail file still prints it. */
  hygieneRest: Finding[];
  /** Ruled before: fine, declined, or already filed. Named, never raised again. */
  carried: { finding: Finding; entry: LedgerEntry }[];
  /** The ledger says fixed, and a run found it again. Loud. */
  regressed: { finding: Finding; entry: LedgerEntry }[];
  refuted: Finding[];
  unverified: Finding[];
  rejected: Rejected[];
  downgraded: string[];
  suggestions: Suggestion[];
};

/** Debt in code nobody edits pays no interest (Fowler), so a finding only the team feels
 *  waits there. That argument is about SOURCE: a slow hook, a CI job or an instruction file
 *  is paid for by every push and every session, never by an edit to it, so a finding whose
 *  home is not source is ranked on its ratio like any other (CUL-3193: the first run sent
 *  the whole `ax` lens and most of `test` to "do not worry" by this rule). */
function quietCode(f: Finding): boolean {
  if (f.feltBy !== 'pm' || !isSource(fileOf(f.where[0] ?? ''))) return false;
  return f.recentRevs !== undefined ? f.recentRevs < MIN_RECENT_REVS : f.changeRank === undefined;
}

export function rank(findings: Finding[], ledger: LedgerEntry[] = [], knownFiles?: Set<string>): Ranked {
  const { ok, rejected, downgraded } = validate(findings, knownFiles);
  const byFp = new Map(ledger.map((e) => [e.fp, e]));
  const out: Ranked = { stakes: [], fixNow: [], thisQuarter: [], dontWorry: [], hygiene: [], hygieneCut: 0, hygieneRest: [], carried: [], regressed: [], refuted: [], unverified: [], rejected, downgraded, suggestions: [] };

  for (const f of [...ok].sort(compare)) {
    if (f.verdict === 'REFUTED') {
      out.refuted.push(f);
      continue;
    }
    const entry = byFp.get(fingerprint(f));
    if (entry?.status === 'fixed') out.regressed.push({ finding: f, entry });
    else if (entry) {
      out.carried.push({ finding: f, entry });
      continue;
    }
    // A missing verdict is unverified, never refuted and never confirmed. Harm still leads:
    // the page errs loud.
    if (f.harm !== 'none') out.stakes.push(f);
    else if (f.verdict === 'UNVERIFIED') out.unverified.push(f);
    else if (f.feltBy === 'nobody') out.hygiene.push(f);
    else if (quietCode(f)) out.dontWorry.push({ finding: f, why: 'nobody is changing this file, so it costs nothing until someone does' });
    else if (ratio(f) >= 2) out.fixNow.push(f);
    else if (ratio(f) >= 1) out.thisQuarter.push(f);
    else out.dontWorry.push({ finding: f, why: 'the fix costs more than it returns' });
  }

  out.hygieneRest = out.hygiene.slice(HYGIENE_CAP);
  out.hygieneCut = out.hygieneRest.length;
  out.hygiene = out.hygiene.slice(0, HYGIENE_CAP);
  out.suggestions = suggest(out);
  return out;
}

/** One suggested issue per class, listing its instances: the filing rule (CLAUDE.md
 *  § Backlog Protocol) files a class, never an instance. The bar is the design critique's:
 *  only what a refuter CONFIRMED becomes an issue. A stakes finding is the exception, and
 *  says so in its text: plausible harm is still raised. */
function suggest(r: Ranked): Suggestion[] {
  const sections: [Suggestion['section'], Finding[]][] = [
    ['stakes', r.stakes],
    ['fixNow', r.fixNow.filter((f) => f.verdict === 'CONFIRMED')],
    ['thisQuarter', r.thisQuarter.filter((f) => f.verdict === 'CONFIRMED')],
  ];
  const out: Suggestion[] = [];
  for (const [section, fs] of sections) {
    for (const f of fs) {
      const open = out.find((s) => s.cls === f.cls);
      if (open) {
        open.instances.push(f);
        continue;
      }
      out.push({ cls: f.cls, title: f.clsTitle, section, instances: [f], priority: section === 'stakes' ? 2 : section === 'fixNow' ? 3 : 4, state: section === 'stakes' ? 'Todo' : 'Backlog', kept: 'none', keptWhy: [] });
    }
  }
  for (const s of out) {
    const k = keptOf({ files: s.instances.flatMap((f) => f.where.map(fileOf)), text: [s.title, ...s.instances.flatMap((f) => [f.title, f.scenario, f.fix])].join('\n') });
    // A stakes finding is kept whatever the words say: uncertain counts as kept.
    s.kept = s.section === 'stakes' && k.kept === 'none' ? 'stakes' : k.kept;
    s.keptWhy = s.section === 'stakes' && k.kept === 'none' ? ['it can lose data, quiet a warning or leak'] : k.reasons;
  }
  return out;
}
