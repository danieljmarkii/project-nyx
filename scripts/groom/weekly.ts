// The weekly grooming pass (CUL-928, docs/workflow-retro-2026-09.md §1 L5, §5 step 6).
//
// WHY CODE. The pass runs unattended once a week, so every rule that decides what it writes,
// what it counts and when it stops lives here, proven by a mutant in
// `guards/groomWeekly.test.ts`. The skill's steps gather the facts and make the step writes
// its boundary table permits; this module turns those facts into the pass's own output: the
// report and the team-call digest (comments on the standing issue), the two memory fields
// rewritten in place, and the kill verdict. Pure: no I/O, no clock (`now` is a fact).
//
// THE RULES (CUL-928, all mechanical):
//   - One standing issue, rewritten in place, never one per run. It must be open: a completed
//     one is reopened first (CUL-719 closed on a merge with five calls unruled).
//   - Comments only. The writes this module emits are `linear.sh comment` and `linear.sh issue update` on the
//     standing issue; never `create_attachment`, which closes an issue on merge.
//   - Two fields of memory, `last_pass` and `carry_forward`. A third would be a database.
//     The pass history the kill criterion reads is each report's own `**Pass record:**` line.
//   - A coverage line per step, so a truncated pass and a complete one never look alike.
//   - The queue as sittings by instrument, plus one bucket: already ruled.
//   - 60 days untouched in the queue: reported with what happens if never done, never written.
//   - The kill criterion, set before the first run (below). Let it fire. Do not tune it.
//   - The weekly digest of team calls (CUL-2886): by class, with the option not taken and the
//     reversal count per class; a class over 10% across four weeks goes back to kept.
//
// EXPECTED YIELD: approximately nothing (predicates.ts says why). A session that widens what
// counts as a finding to keep the pass alive is the failure the kill criterion exists to end.

import { CLINICAL_WORDS, classesBackToKept, teamCallClass, type TeamCall, type TeamCallClass } from '../kept/kept.ts';

export const STANDING_ISSUE = 'CUL-1962';
export const KILL_WINDOW = 5;
export const UNTOUCHED_DAYS = 60;
export const DIGEST_DAYS = 7;
export const KILL_CRITERION = 'median zero new findings over five consecutive complete passes';
const DAY = 86_400_000;

// ── Step order, by measured yield ───────────────────────────────────────────────────────────
// The checks that fire lead; the merged-PR status reconciliation (step 1: zero findings across
// the 2026-08-29 and 2026-09-06 passes) runs last. Steps 12 (the queue) and 15 (the count) are
// rendered, not detected, so they are not finding steps.
export const STEP_ORDER: { step: string; name: string }[] = [
  { step: '6', name: 'label and state hygiene' },
  { step: '4', name: 'In Progress sorting' },
  { step: '3', name: 'the deploy ledger' },
  { step: '7', name: 'closed carrying unfinished' },
  { step: '2', name: 'open PRs' },
  { step: '13', name: 'prune' },
  { step: '14', name: 'veto window' },
  { step: '16', name: 'gates as relations' },
  { step: '17', name: 'orphaned follow-ups' },
  { step: '18', name: 'parked sitting' },
  { step: '9', name: 'issue contract' },
  { step: '10', name: 'duplicates' },
  { step: '5', name: 'narrowed against the tree' },
  { step: '8', name: 'aged priorities' },
  { step: '11', name: 'relevant now' },
  { step: '1', name: 'merged-PR status reconciliation' },
];

export interface Finding {
  id: string; // `CUL-NNN`
  line: string;
  /** The pass wrote it under the skill's boundary table; an applied finding is not carried. */
  applied?: boolean;
}

export interface StepReport {
  step: string;
  candidates: number;
  read: number;
  findings: Finding[];
}

export interface Comment {
  body: string;
  createdAt: string;
}

export interface QueueItem {
  id: string;
  title: string;
  description: string;
  labels: string[];
  createdAt: string;
  /** The newest comment by anyone but a pass; null when there is none. Ignored when `comments` is given. */
  lastHumanCommentAt: string | null;
  /** The item's comments: when present, the pass finds the newest human one itself (`lastHumanAt`). */
  comments?: Comment[];
}

export interface TeamCallFact {
  issue: string;
  /** The `**Team call**` comment. */
  body: string;
  at: string;
  labels: string[];
  files?: string[];
  replies: Comment[];
}

export interface WeeklyFacts {
  now: string;
  standing: { id: string; stateType: string; description: string; comments: Comment[] };
  steps: StepReport[];
  /** carry_forward ids this pass re-read (any verdict). One not read makes the pass incomplete. */
  carriedRead: string[];
  queue: QueueItem[];
  /** Every `**Team call**` comment of the last four weeks the pass found, and how many issues it read for them. */
  teamCalls: TeamCallFact[];
  teamCallsRead: { read: number; of: number };
}

export type Write =
  | { tool: 'linear.sh issue update'; id: string; state: 'Todo' }
  | { tool: 'linear.sh issue update'; id: string; patch: { op: 'replace'; old_string: string; new_string: string }[] }
  | { tool: 'linear.sh comment'; issueId: string; body: string };

export interface WeeklyResult {
  writes: Write[];
  report: string;
  digest: string;
  newFindings: number;
  complete: boolean;
  killed: boolean;
}

// ── The standing issue ──────────────────────────────────────────────────────────────────────

const CLOSED = new Set(['completed', 'canceled', 'duplicate']);

/** A standing issue in a completed state is reopened before anything else is written. */
export function mustReopen(stateType: string): boolean {
  return CLOSED.has(stateType.trim().toLowerCase());
}

const FIELD = (name: string) => new RegExp(`^\\*\\*${name}:\\*\\*[ \\t]*(.*)$`, 'gm');

export interface Memory {
  lastPass: string;
  carryForward: string;
  lastPassLine: string;
  carryForwardLine: string;
}

/** The two fields, each exactly once. Missing or doubled refuses: the pass rewrites in place or not at all. */
export function parseMemory(description: string): Memory {
  const one = (name: string) => {
    const hits = [...description.matchAll(FIELD(name))];
    if (hits.length !== 1) throw new Error(`the standing issue must carry **${name}:** exactly once (found ${hits.length})`);
    return hits[0];
  };
  const lp = one('last_pass');
  const cf = one('carry_forward');
  // A field continued on the next line would be half read and half rewritten: refuse it.
  for (const h of [lp, cf]) {
    const next = description.slice((h.index ?? 0) + h[0].length).split('\n')[1];
    if (next !== undefined && next.trim() !== '') throw new Error(`the standing issue's **${h === lp ? 'last_pass' : 'carry_forward'}:** must be one line, followed by a blank line`);
  }
  return { lastPass: lp[1], carryForward: cf[1], lastPassLine: lp[0], carryForwardLine: cf[0] };
}

const DISABLED = /disabled \(kill criterion/i;

export function isDisabled(m: Memory): boolean {
  return DISABLED.test(m.lastPass);
}

export const idsIn = (s: string): string[] => [...new Set(s.match(/\bCUL-\d+\b/g) ?? [])];

const PROSE_MARK = ' · for a human, not by id: ';
const PASS_CARRY = /^(?:none|CUL-\d+(?:, CUL-\d+)* \(\d+; the lines are in the [\d-]+ report\))/;

/** What a carry_forward holds beyond the pass's own id list: an attended pass's whole text, or
 *  the prose an earlier weekly pass kept after its marker. Empty when the pass wrote it all. */
export function carriedProse(carryForward: string): string {
  const t = carryForward.trim();
  const i = t.indexOf(PROSE_MARK.trim());
  if (PASS_CARRY.test(t)) return i >= 0 ? t.slice(i + PROSE_MARK.trim().length).trim() : '';
  return t;
}

// ── Coverage ────────────────────────────────────────────────────────────────────────────────

export function coverageLine(s: StepReport | undefined, step: string): string {
  return s ? `step ${step}: ${s.read} of ${s.candidates} candidates read` : `step ${step}: not run`;
}

/** Complete only when every finding step ran, read all its candidates, and every carried id was re-read. */
export function isComplete(steps: StepReport[], carried: string[], carriedRead: string[]): boolean {
  const byStep = new Map(steps.map((s) => [s.step, s]));
  const allRead = STEP_ORDER.every(({ step }) => {
    const s = byStep.get(step);
    return s !== undefined && s.read >= s.candidates;
  });
  return allRead && carried.every((id) => carriedRead.includes(id));
}

// ── The kill criterion ──────────────────────────────────────────────────────────────────────

const PASS_RECORD = /\*\*Pass record:\*\*\s*new findings (\d+) · complete (yes|no)/;

export interface PassRecord {
  at: string;
  /** The pass's date, from its report heading (the comment's UTC day when the heading has none). */
  date?: string;
  newFindings: number;
  complete: boolean;
}

const REPORT_HEAD = /^## Weekly grooming pass(?: — (\d{4}-\d{2}-\d{2}))?/m;

/** The pass's own reports only (its heading), oldest first, ONE per pass date: a retried pass
 *  (a comment posted, the memory patch failed, the run repeated) counts once, the latest kept. */
export function passHistory(comments: Comment[]): PassRecord[] {
  const byDate = new Map<string, PassRecord>();
  const recs = comments
    .map((c) => ({ c, m: c.body.match(PASS_RECORD), h: c.body.match(REPORT_HEAD) }))
    .filter((x): x is { c: Comment; m: RegExpMatchArray; h: RegExpMatchArray } => x.m !== null && x.h !== null)
    .map(({ c, m, h }) => ({ date: h[1] ?? c.createdAt.slice(0, 10), rec: { at: c.createdAt, date: h[1] ?? c.createdAt.slice(0, 10), newFindings: Number(m[1]), complete: m[2] === 'yes' } }))
    .sort((a, b) => Date.parse(a.rec.at) - Date.parse(b.rec.at));
  for (const { date, rec } of recs) byDate.set(date, rec);
  return [...byDate.values()]; // oldest first: recs are sorted, and a re-set key keeps its place
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Only complete passes count: a truncated zero is not a quiet week. Fewer than five never kills. */
export function killVerdict(history: PassRecord[]): { killed: boolean; window: number[] } {
  const window = history.filter((p) => p.complete).slice(-KILL_WINDOW).map((p) => p.newFindings);
  return { killed: window.length === KILL_WINDOW && median(window) === 0, window };
}

// ── The queue, as sittings ──────────────────────────────────────────────────────────────────

/** The TL;DR's first line, markup stripped; the description's first line when there is no TL;DR. */
export function tldrFirstLine(description: string): string {
  const m = description.match(/TL;DR[^\n]*?(?::\**|\n)\s*([^\n]+)/i);
  const line = m ? m[1] : (description.split('\n').find((l) => l.trim()) ?? '');
  return line.replace(/[*_`]/g, '').trim();
}

export type Instrument = 'phone' | 'chen' | 'codespace' | 'console' | 'docket';

// First match wins, in this order: a device check of a clinical flow is still a phone sitting.
const INSTRUMENTS: { k: Instrument; re: RegExp }[] = [
  { k: 'phone', re: /\byour phone\b|\bon (?:the|a) (?:phone|device)\b|\bdevice (?:check|pass|QA|sitting|test)s?\b|\bon-device\b|\bTestFlight\b|\bQA script\b/i },
  // Not a bare "vet": "a vet most wants to see" (CUL-507) is a product ruling, not a clinical sitting.
  { k: 'chen', re: /\bDr\.? Chen\b|\bclinical\b/i },
  { k: 'codespace', re: /\bCodespace\b|\bdeploy\w*|\bredeploy\w*/i },
  { k: 'console', re: /\bApp Store Connect\b|\bdashboard\b|\bconsole\b|\bsecrets?\b|\btoggle\b/i },
];

export function instrumentOf(item: Pick<QueueItem, 'description'>): Instrument {
  const line = tldrFirstLine(item.description);
  return INSTRUMENTS.find((i) => i.re.test(line))?.k ?? 'docket';
}

const SITTING: Record<Instrument, (n: number) => string> = {
  phone: (n) => `On the phone — ${n} check${n === 1 ? '' : 's'}, one session`,
  chen: (n) => `With Dr. Chen — ${n} ruling${n === 1 ? '' : 's'}, CUL-583 books it`,
  codespace: (n) => `One Codespace command — ${n} deploy${n === 1 ? '' : 's'}`,
  console: (n) => `At a console — ${n} task${n === 1 ? '' : 's'}`,
  docket: (n) => `At the docket — ${n} ruling${n === 1 ? '' : 's'}, two 30-minute sittings a week`,
};

// Invariants CLAUDE.md marks "no PM confirmation required to enforce": the design principles,
// the engineering hard constraints and Pets > $. An ask one of them answers is a candidate to
// close. Never one with clinical or privacy substance: those stay in their sitting (loud).
const ALREADY_RULED: { name: string; re: RegExp }[] = [
  { name: 'Pets > $', re: /\bPets\s*>\s*\$|\bpremium wraps convenience\b/i },
  { name: 'a design principle', re: /\bPrinciple\s+[1-9]\b/i },
  { name: 'soft deletes only', re: /\bsoft[- ]delet\w*/i },
  { name: 'timestamps in UTC', re: /\bstored? (?:in )?UTC\b|\bUTC timestamps?\b/i },
  { name: 'last-write-wins', re: /\blast[- ]write[- ]wins\b/i },
  { name: 'managed Expo, no ejection', re: /\beject\w*/i },
];
const KEPT_LABELS = /^(gate:clinical|gate:privacy|area:privacy\/rls|area:correctness|liveharm)$/;

export function alreadyRuled(item: QueueItem): string | null {
  const text = `${item.title}\n${item.description}`;
  if (item.labels.some((l) => KEPT_LABELS.test(l.toLowerCase().replace(/\s+/g, '')))) return null;
  if (CLINICAL_WORDS.test(text)) return null;
  return ALREADY_RULED.find((r) => r.re.test(tldrFirstLine(item.description)))?.name ?? null;
}

export function isDispatchIndex(item: Pick<QueueItem, 'title'>): boolean {
  return /^\/dispatch:/.test(item.title.trim());
}

export function renderSittings(queue: QueueItem[]): string[] {
  const out: string[] = [];
  const ruled: string[] = [];
  const by = new Map<Instrument, string[]>();
  for (const q of queue) {
    if (isDispatchIndex(q)) continue;
    const inv = alreadyRuled(q);
    if (inv) ruled.push(`${q.id} (${inv})`);
    else by.set(instrumentOf(q), [...(by.get(instrumentOf(q)) ?? []), q.id]);
  }
  const order: Instrument[] = ['phone', 'chen', 'codespace', 'console', 'docket'];
  for (const k of order) {
    const ids = by.get(k);
    if (ids?.length) out.push(`- **${SITTING[k](ids.length)}**: ${ids.join(', ')}`);
  }
  const index = queue.filter(isDispatchIndex).map((q) => q.id);
  if (index.length) out.push(`- /dispatch indexes (not questions): ${index.join(', ')}`);
  out.push(ruled.length ? `- **Already ruled — candidates to close** (${ruled.length}): ${ruled.join(', ')}` : '- **Already ruled — candidates to close**: none');
  return out;
}

// ── 60 days untouched: report, never write ──────────────────────────────────────────────────

export function ifNeverDone(description: string): string {
  const m = description.match(/^\*\*Blocks:\*\*[ \t]*(.*)$/m);
  const text = m ? m[1].replace(/[*_`]/g, '').trim() : '';
  if (!text) return 'it names no Blocks: line, so nothing is recorded as waiting on it';
  if (/^(?:—|-|–|nothing|none|n\/a)/i.test(text)) return 'its Blocks: line says nothing waits on it';
  return `it holds back ${text.replace(/[.\s]+$/, '')}`;
}

export function untouched(queue: QueueItem[], now: string): string[] {
  const t = Date.parse(now);
  return queue
    .filter((q) => !isDispatchIndex(q))
    .map((q) => {
      const human = q.comments ? lastHumanAt(q.comments) : q.lastHumanCommentAt;
      const last = Math.max(Date.parse(q.createdAt) || 0, human ? Date.parse(human) || 0 : 0);
      return { q, days: Math.floor((t - last) / DAY), since: new Date(last).toISOString().slice(0, 10) };
    })
    .filter((x) => x.days >= UNTOUCHED_DAYS)
    .sort((a, b) => b.days - a.days)
    .map(({ q, days, since }) => `- ${q.id} untouched since ${since} (${days} days). If never done: ${ifNeverDone(q.description)}.`);
}

// ── The weekly digest of team calls ─────────────────────────────────────────────────────────

/** A reply carrying a signature line (`— Engineer lens, …`, `— session …`, `— /dispatch, …`) is an
 *  agent's; any other later reply is the PM's, and reverses the call. Blind spot: a PM reply
 *  whose LAST line opens with an em dash reads as an agent's. */
const AGENT_SIGNED = /^\s*—\s*\S/;
/** Mid-line, as the skill's own example signs: `… — Product Owner lens, grooming pass 2026-10-23`. */
const SIGNED_INLINE = /\s—\s[^—\n]*\b(?:lens|session|grooming pass|\/dispatch)\b[^—\n]*$/;
const signedByAgent = (body: string): boolean => {
  const last = (body.trimEnd().split('\n').pop() ?? '').replace(/^[\s*_>]+|[\s*_]+$/g, '');
  return AGENT_SIGNED.test(last) || SIGNED_INLINE.test(last);
};

/** The newest comment not signed by an agent (the same signature rule as a reversal), or null. */
export function lastHumanAt(comments: Comment[]): string | null {
  const t = comments.filter((c) => !signedByAgent(c.body) && !/^\s*\*\*Claimed\*\*/.test(c.body)).map((c) => Date.parse(c.createdAt)).filter(Number.isFinite);
  return t.length ? new Date(Math.max(...t)).toISOString() : null;
}

export function isReversed(c: Pick<TeamCallFact, 'replies' | 'at'>): boolean {
  return c.replies.some((r) => Date.parse(r.createdAt) > Date.parse(c.at) && !signedByAgent(r.body));
}

const CALL_MAX = 200;

/** Both shapes on the board: `**Team call** (Designer). …  Not taken: "x".` (the skill's) and
 *  `**Team call** — Dir. of Engineering lens. … Option not taken: x.` (what sessions write). */
export function parseTeamCall(body: string): { lens: string; call: string; notTaken: string | null } {
  const head = body.match(/\*\*Team call\*\*\s*(?:\(([^)\n]+)\)|[—–-]\s*([^\n]+?)\s+lens\b[^.:\n]*)?[.:]?\s*/);
  const lens = (head?.[1] ?? head?.[2] ?? 'lens not named').trim();
  const rest = head ? body.slice((head.index ?? 0) + head[0].length) : body;
  const [before] = rest.split(/\s*(?:Option )?not taken:/i);
  const call = before.replace(/\s+/g, ' ').trim();
  const nt = rest.match(/(?:Option )?not taken:\s*([\s\S]*?)(?:\.(?=\s|$)|\n|$)/i);
  return { lens, call: call.length > CALL_MAX ? `${call.slice(0, CALL_MAX - 1)}…` : call, notTaken: nt ? nt[1].trim() : null };
}

export function renderDigest(f: Pick<WeeklyFacts, 'now' | 'teamCalls' | 'teamCallsRead'>): string {
  const t = Date.parse(f.now);
  const calls = f.teamCalls.filter((c) => Date.parse(c.at) <= t && Date.parse(c.at) > t - 4 * DIGEST_DAYS * DAY);
  const week = calls.filter((c) => Date.parse(c.at) > t - DIGEST_DAYS * DAY);
  const cls = (c: TeamCallFact): TeamCallClass => teamCallClass({ labels: c.labels, files: c.files, text: c.body });
  const lines = [
    `**Team calls, week to ${f.now.slice(0, 10)}** — ${week.length} logged, ${week.filter(isReversed).length} reversed. A PM reply under a call reverses it.`,
    `coverage: ${f.teamCallsRead.read} of ${f.teamCallsRead.of} issues read for team calls`,
  ];
  if (!week.length) lines.push('', 'No team calls logged this week.');
  for (const k of ['engineering', 'copy', 'ux', 'doc'] as TeamCallClass[]) {
    const mine = week.filter((c) => cls(c) === k);
    if (!mine.length) continue;
    lines.push('', `**${k}** (${mine.length})`);
    for (const c of mine) {
      const p = parseTeamCall(c.body);
      lines.push(`- ${c.issue} (${p.lens}): ${p.call} · not taken: ${p.notTaken ?? '(not named on the call)'}${isReversed(c) ? ' · **reversed**' : ''}`);
    }
  }
  const asCalls: TeamCall[] = calls.map((c) => ({ issue: c.issue, cls: cls(c), at: c.at, reversed: isReversed(c) }));
  const counts = (['engineering', 'copy', 'ux', 'doc'] as TeamCallClass[])
    .map((k) => {
      const mine = asCalls.filter((c) => c.cls === k);
      return mine.length ? `${k} ${mine.filter((c) => c.reversed).length} of ${mine.length}` : null;
    })
    .filter(Boolean);
  lines.push('', `**Reversals, last four weeks:** ${counts.length ? counts.join(' · ') : 'no calls'}`);
  for (const b of classesBackToKept(asCalls, f.now)) lines.push(`- **${b.sentence}** It goes back to the kept list: the PM rules it until a later digest shows the class under 10%.`);
  lines.push('', `— Product Owner lens, grooming pass ${f.now.slice(0, 10)}`);
  return lines.join('\n');
}

// ── The pass ────────────────────────────────────────────────────────────────────────────────

export function runWeekly(f: WeeklyFacts): WeeklyResult {
  if (f.standing.id !== STANDING_ISSUE) throw new Error(`the standing issue is ${STANDING_ISSUE}, not ${f.standing.id}`);
  if (!Number.isFinite(Date.parse(f.now))) throw new Error('facts refused: `now` is not a time');
  const known = new Set(STEP_ORDER.map((s) => s.step));
  for (const s of f.steps) if (!known.has(s.step)) throw new Error(`facts refused: step ${s.step} is not a finding step`);
  if (new Set(f.steps.map((s) => s.step)).size !== f.steps.length) throw new Error('facts refused: a step is reported twice');

  const mem = parseMemory(f.standing.description);
  if (isDisabled(mem)) throw new Error(`the pass is disabled: ${mem.lastPass}`);
  const date = f.now.slice(0, 10);
  const carried = idsIn(mem.carryForward);

  const byStep = new Map(f.steps.map((s) => [s.step, s]));
  const all = STEP_ORDER.flatMap(({ step }) => byStep.get(step)?.findings ?? []);
  const found = [...new Set(all.map((x) => x.id))];
  const newFindings = found.filter((id) => !carried.includes(id)).length;
  // A carried id this pass did not re-read stays carried: dropping it is the 2026-09-06 failure.
  const unread = carried.filter((id) => !f.carriedRead.includes(id));
  const nextCarry = [...new Set([...all.filter((x) => !x.applied).map((x) => x.id), ...unread])];
  const complete = isComplete(f.steps, carried, f.carriedRead);

  const history = [...passHistory(f.standing.comments).filter((p) => p.date !== date), { at: f.now, newFindings, complete }];
  const kill = killVerdict(history);
  const reopen = mustReopen(f.standing.stateType);

  const r: string[] = [`## Weekly grooming pass — ${date}`, ''];
  r.push(reopen ? `**Standing issue:** was \`${f.standing.stateType}\`, reopened to Todo before this report.` : '**Standing issue:** open.');
  r.push('', '### Coverage');
  for (const { step } of STEP_ORDER) r.push(`- ${coverageLine(byStep.get(step), step)}`);
  r.push(`- carry_forward: ${carried.filter((id) => f.carriedRead.includes(id)).length} of ${carried.length} re-read${carriedProse(mem.carryForward) ? '; its prose is kept for a human, not re-read' : ''}`);
  r.push('', '### Applied this pass');
  const applied = all.filter((x) => x.applied);
  r.push(...(applied.length ? applied.map((x) => `- ${x.id}: ${x.line}`) : ['- none']));
  r.push('', '### Reported, not applied');
  for (const { step, name } of STEP_ORDER) {
    const rep = (byStep.get(step)?.findings ?? []).filter((x) => !x.applied);
    if (rep.length) r.push(`**Step ${step} · ${name}** — ${rep.map((x) => `${x.id}: ${x.line}`).join(' · ')}`);
  }
  r.push('', '### The PM queue, as sittings', ...renderSittings(f.queue));
  const stale = untouched(f.queue, f.now);
  r.push('', `### Untouched ${UNTOUCHED_DAYS} days (report only; a human decides)`, ...(stale.length ? stale : ['- none']));
  r.push('', `### Kill criterion: ${KILL_CRITERION}`);
  r.push(`- complete passes counted: ${kill.window.length} of ${KILL_WINDOW} · new findings ${kill.window.join(', ') || '—'}`);
  if (kill.killed) r.push(`- **Disabled.** The criterion fired: ${KILL_CRITERION} (${kill.window.join(', ')}). This is the last pass. Delete the weekly schedule; a human decides whether anything replaces it.`);
  r.push('', `**Pass record:** new findings ${newFindings} · complete ${complete ? 'yes' : 'no'}`, '', `— Product Owner lens, grooming pass ${date}`);

  const lastPass = kill.killed ? `${date} — disabled (kill criterion: ${KILL_CRITERION})` : `${date} (weekly pass; ${newFindings} new, ${complete ? 'complete' : 'incomplete'})`;
  // Prose an attended pass carried ("H3, clinical voice row 2") has no id to re-read: it rides
  // along verbatim for a human, never dropped by the rewrite.
  const prose = carriedProse(mem.carryForward);
  const ids = nextCarry.length ? `${nextCarry.join(', ')} (${nextCarry.length}; the lines are in the ${date} report)` : 'none';
  const carry = prose ? `${ids}${PROSE_MARK}${prose}` : ids;
  const writes: Write[] = [];
  if (reopen) writes.push({ tool: 'linear.sh issue update', id: STANDING_ISSUE, state: 'Todo' });
  const report = r.join('\n');
  const digest = renderDigest(f);
  writes.push({ tool: 'linear.sh comment', issueId: STANDING_ISSUE, body: report });
  writes.push({ tool: 'linear.sh comment', issueId: STANDING_ISSUE, body: digest });
  // Memory last: a comment that fails to post leaves last_pass where it was.
  writes.push({
    tool: 'linear.sh issue update',
    id: STANDING_ISSUE,
    patch: [
      { op: 'replace', old_string: mem.lastPassLine, new_string: `**last_pass:** ${lastPass}` },
      { op: 'replace', old_string: mem.carryForwardLine, new_string: `**carry_forward:** ${carry}` },
    ],
  });
  return { writes, report, digest, newFindings, complete, killed: kill.killed };
}
