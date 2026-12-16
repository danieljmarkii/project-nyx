// Two counts on what the rows' sessions file (CUL-2992; dispatch.md § The sort rule 5).
//
//   - THE CAP (ruled 2026-12-04): a row's session files at most FINDINGS_CAP findings
//     `relatedTo` the row's issue. Over it, the dispatcher holds the row's merge note (the
//     stall note, stall.ts) and folds the counted findings into one class issue, which then
//     counts as one. A safety finding (`Live harm`, `Gate: clinical`, `Gate: privacy`, or
//     anything the sort reads as harm) is never counted and never folded: it stays its own
//     issue.
//   - THE CLASS STOP (PM, 2026-12-16): a project's third issue in one class (the same write
//     path, surface or screen) stops the dispatcher offering rows for that class. It becomes
//     a third alarm (alarms.ts): it holds the class's unlaunched rows and door-3 candidates
//     and asks for one design brief on the class issue. It never holds a `Live harm` row, a
//     door-1 fix or a door-2 gate: the stop holds new rows, not stopgaps.
//
// WHY. The board grew faster than work closed: intake ran 1.7 to 1.8 opened per closed for
// four grooming passes, and Correct the visit alone opened 71 issues. The class rule was
// already prose in every child's prompt and did not move the ratio (law L2: a rule without
// a check fires almost never). Visit summary's paperwork screen took 13 class issues
// (CUL-3062 to CUL-3099) before anyone asked whether the approach was right.
//
// Pure: every fact is an argument; nothing here reads the network or the clock.
//
// STATED BLIND SPOTS (C-38):
//   - A row's findings are the open ones `relatedTo` its issue and created at or after its
//     earliest launch. A finding that names the row only in prose, or that a session filed
//     before the launch line was written, is unseen.
//   - A class is the `surface` the dispatcher reads into the facts file, as it reads `keys`.
//     A project finding with no `surface` counts toward no class; the CLI prints every such
//     finding, so an unread one is loud, never silently uncounted.
//   - The class count starts after the PM's newest `**Class ruled**` comment on the class
//     (`classRulings`). A ruling the dispatcher did not read leaves the stop on: louder.

import { normRow, type Page, type RowId } from './page.ts';
import type { Alarm } from './alarms.ts';
import { HARM_GATES, LIVE_HARM, type Candidate } from './sort.ts';
import type { Launch } from './plan.ts';

export const FINDINGS_CAP = 3;
export const CLASS_STOP_AT = 3;

const ms = (iso: string) => new Date(iso).getTime(); // parsed, never lexical (C-40)
const labelKey = (l: string) => l.toLowerCase().replace(/\s+/g, '');
const SAFETY = [LIVE_HARM, ...HARM_GATES].map(labelKey);

// Never capped, never folded: a safety label, or the sort's harm read.
export const hasSafetyLabel = (labels: string[]) => labels.some((l) => SAFETY.includes(labelKey(l)));
export function isSafety(c: Pick<Candidate, 'id' | 'labels'>, harm: Set<string>): boolean {
  return harm.has(c.id) || hasSafetyLabel(c.labels);
}

export type RowFindings = {
  row: string; // `PR-41`, or the issue id for a `--row` launch
  issues: string[];
  counted: string[]; // capped findings, oldest first
  safety: string[]; // uncapped
  over: boolean;
  // A Live harm or Gate: row is a safety fix: its note is never held, whatever it filed.
  safetyRow: boolean;
};

export type CapInput = {
  alias: string;
  launches: Launch[];
  page: Page;
  findings: Candidate[];
  harm: Set<string>; // ids the sort read as harm (door 1, door 2, or a harm finding the gate parked)
  liveHarm: Set<string>; // issues carrying Live harm or a Gate: label, or sorted to door 1 or 2: a safety row
};

const label = (row: string) => (/^CUL-\d+$/.test(row) ? row : `PR-${row}`);

export function findingsPerRow(input: CapInput): RowFindings[] {
  const first = new Map<string, Launch>();
  for (const l of input.launches.filter((x) => x.project === input.alias)) {
    const prior = first.get(l.row);
    if (!prior || ms(l.at) < ms(prior.at)) first.set(l.row, l);
  }
  const out: RowFindings[] = [];
  for (const [row, l] of first) {
    const pageRow = input.page.rows.find((r) => r.id && normRow(r.id) === normRow(row));
    const issues = [...new Set([l.issue, ...(pageRow?.issues ?? [])].filter(Boolean))];
    const mine = input.findings
      .filter((c) => c.open && !issues.includes(c.id) && ms(c.createdAt) >= ms(l.at) && (c.relatedTo ?? []).some((i) => issues.includes(i)))
      .sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
    if (!mine.length) continue;
    const counted = mine.filter((c) => !isSafety(c, input.harm)).map((c) => c.id);
    const safety = mine.filter((c) => isSafety(c, input.harm)).map((c) => c.id);
    out.push({ row: label(row), issues, counted, safety, over: counted.length > FINDINGS_CAP, safetyRow: issues.some((i) => input.liveHarm.has(i)) });
  }
  return out.sort((a, b) => Number(b.over) - Number(a.over) || a.row.localeCompare(b.row));
}

export function findingsLine(rows: RowFindings[]): string {
  if (!rows.length) return `Findings per row (cap ${FINDINGS_CAP}, safety uncapped): none filed`;
  const part = (r: RowFindings) =>
    `${r.row} ${r.counted.length}${r.safety.length ? ` + ${r.safety.length} safety` : ''}` +
    (r.over
      ? r.safetyRow
        ? ` over the cap: fold ${r.counted.join(', ')} into one class issue (a safety fix: its merge note is never held)`
        : ` over the cap: its merge note waits until ${r.counted.join(', ')} fold into one class issue`
      : '');
  return `Findings per row (cap ${FINDINGS_CAP}, safety uncapped): ${rows.map(part).join(' · ')}`;
}

// ---- the class stop ------------------------------------------------------------------

export const surfaceKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export type ClassStopInput = {
  page: Page;
  findings: Candidate[]; // the project's, closed ones included (the count is of issues filed)
  classRulings?: Record<string, string>; // surface → the PM's newest `**Class ruled**` time
  door3: { id: string; blocks: RowId }[];
  rowState: (row: RowId) => 'merged' | 'unlaunched' | 'launched';
  liveHarm: Set<string>; // a row on one, or a door-1 fix or door-2 gate, is never held
};

export function classStops(input: ClassStopInput): Alarm[] {
  const rulings = new Map(Object.entries(input.classRulings ?? {}).map(([k, v]) => [surfaceKey(k), v]));
  const byClass = new Map<string, Candidate[]>();
  for (const c of input.findings) {
    if (!c.inProject || !c.surface?.trim()) continue;
    const k = surfaceKey(c.surface);
    const ruled = rulings.get(k);
    if (ruled && ms(c.createdAt) <= ms(ruled)) continue;
    byClass.set(k, [...(byClass.get(k) ?? []), c]);
  }
  const alarms: Alarm[] = [];
  for (const [k, cs] of byClass) {
    if (cs.length < CLASS_STOP_AT) continue;
    const ids = new Set(cs.map((c) => c.id));
    // Oldest first, ties by issue number, so the list and the brief's target are stable.
    const num = (id: string) => Number(id.replace(/\D/g, ''));
    const oldest = [...cs].sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || num(a.id) - num(b.id));
    const newest = [...oldest].reverse();
    const target = (newest.find((c) => c.open) ?? newest[0]).id;
    const briefed = cs.find((c) => c.classBrief);
    const rows = input.page.rows.filter(
      (r) => r.id && [...r.issues, ...r.parents].some((i) => ids.has(i)) && input.rowState(r.id) === 'unlaunched' && !r.issues.some((i) => input.liveHarm.has(i)),
    );
    const cands = input.door3.filter((d) => ids.has(d.id) && !input.liveHarm.has(d.id));
    const named = oldest.map((c) => c.id);
    alarms.push({
      kind: 'class-stop',
      root: target,
      count: cs.length,
      under: named,
      holdsRows: rows.map((r) => r.id),
      holdsCandidates: cands.map((c) => c.id),
      reason: `class stop: ${cs.length} issues on ${k}, design brief first`,
      fork: briefed
        ? `${k} has ${cs.length} issues (${named.join(', ')}); the design brief is on ${briefed.id}. Its rows wait for the PM's **Class ruled** comment.`
        : `${k} has ${cs.length} issues (${named.join(', ')}). Post one design brief on ${target}: what keeps failing, and whether the approach needs to change.`,
      stopgap: false,
      stopgapWhy: 'the stop holds new rows, not stopgaps: a Live harm instance stays its own issue',
    });
  }
  return alarms;
}

// Rows whose merge note is held: over the cap and not a safety fix.
export const heldRows = (rows: RowFindings[]) => rows.filter((r) => r.over && !r.safetyRow).map((r) => r.row);

// Open project findings the class count cannot see, printed so the gap is loud (a closed one
// is not listed: the warning is for what the dispatcher can still read).
export function unreadSurfaces(findings: Candidate[]): string[] {
  return findings.filter((c) => c.inProject && c.open && !c.surface?.trim()).map((c) => c.id);
}
