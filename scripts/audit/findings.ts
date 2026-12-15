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
  /** The home file's hotspot rank (1 is the most changed). Absent: nobody is changing it. */
  changeRank?: number;
};

const WHERE = /^([^\s:]+):(\d+)/;
export const fileOf = (where: string) => WHERE.exec(where)?.[1] ?? '';
const REWRITE = /\brewrit(e|ing|ten)\b|\bfrom scratch\b|\bstart over\b/i;
const isBand = (n: unknown): n is Band => n === 1 || n === 2 || n === 3;

export type Rejected = { id: string; why: string };

/** Drops what cannot stand, and downgrades a confirmation nothing backs. `knownFiles` is
 *  the tracked tree (`git ls-files`); pass it, or an invented path passes unseen. */
export function validate(findings: Finding[], knownFiles?: Set<string>): { ok: Finding[]; rejected: Rejected[]; downgraded: string[] } {
  const ok: Finding[] = [];
  const rejected: Rejected[] = [];
  const downgraded: string[] = [];
  for (const raw of findings) {
    const f = { ...raw };
    const files = (f.where ?? []).map(fileOf);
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

export function rank(findings: Finding[], ledger: LedgerEntry[] = [], knownFiles?: Set<string>): Ranked {
  const { ok, rejected, downgraded } = validate(findings, knownFiles);
  const byFp = new Map(ledger.map((e) => [e.fp, e]));
  const out: Ranked = { stakes: [], fixNow: [], thisQuarter: [], dontWorry: [], hygiene: [], hygieneCut: 0, carried: [], regressed: [], refuted: [], unverified: [], rejected, downgraded, suggestions: [] };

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
    else if (f.feltBy === 'pm' && f.changeRank === undefined) out.dontWorry.push({ finding: f, why: 'nobody is changing this file, so it costs nothing until someone does' });
    else if (ratio(f) >= 2) out.fixNow.push(f);
    else if (ratio(f) >= 1) out.thisQuarter.push(f);
    else out.dontWorry.push({ finding: f, why: 'the fix costs more than it returns' });
  }

  out.hygieneCut = Math.max(0, out.hygiene.length - HYGIENE_CAP);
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
