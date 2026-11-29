// The ruling sheet (CUL-2878, D5 of CUL-2854): single kept rulings on one page.
//
// WHAT THIS MODULE IS. The page (`docs/ruling-sheet.html`) shows rows and stores taps; it
// writes nothing to Linear. A session does the rest with this module:
//   rowsFrom(issues)        a saved read of the `Waiting on PM` label → the rows to seed
//   checkTap(row, tap)      the gate every stored tap passes before it is applied
//   planWrites(rows, taps)  the Linear writes a sitting makes, as a dry run to show the PM
//   agreement(rows, taps)   how often the PM took the team's recommendation, per class
//
// THE RULING (PM, 2026-11-21, D5 on CUL-2854): a tap on the sheet counts as the PM's
// ruling. On a never-list row (kept: stakes, `scripts/kept/kept.ts`) the recommendation is
// shown and nothing is preselected, and a tap needs a second confirming tap. Design rounds
// never reach the sheet: they need a mock and a conversation.
//
// WHY THE GATE IS HERE AND NOT ONLY ON THE PAGE. The page enforces the two taps, but a
// page is code anyone with edit access can republish, and a tap row can be written by any
// Editor. So the apply step re-checks every tap: a never-list tap with no option, no
// confirm, an option the brief does not offer, or a brief that changed after the tap is
// refused and writes nothing. That errs loud (a ruling asked again), never quiet.
//
// Pure: no I/O, no clock. cli.ts is the shell.
//
// STATED BLIND SPOTS (C-38):
//   - A brief is found by its shape (a top-level comment, or the description, holding
//     `**Deciding:**` and `**Options:**` with `- (a)` bullets). A brief written another way
//     is skipped with its reason, never guessed at.
//   - The class is read from words and labels by kept.ts; a brief that cites no file reads
//     as unread surface and is held to two taps. That is the loud direction, by design.
//   - "Single ruling" is one `**Deciding:**` in the newest brief. A round written as one
//     brief with several options per line would read as one ruling; the title and label
//     rules below catch the rounds on today's queue.

import { keptOf, type Kept } from '../kept/kept.ts';

export const WAITING_LABEL = 'Waiting on PM';

export type IssueComment = { id: string; body: string; createdAt: string; parentId?: string | null };
export type IssueRead = {
  id: string; // CUL-NNN
  title: string;
  labels: string[];
  description?: string;
  url?: string;
  comments: IssueComment[];
};

// The class a ruling's agreement rate is counted under. The first serious reason wins.
export type RulingClass = 'clinical' | 'privacy' | 'money' | 'schema' | 'app-store' | 'irreversible' | 'deploy' | 'scope' | 'unread';

export type Option = { key: string; text: string };
export type Row = {
  issue: string;
  title: string;
  url: string;
  kept: Kept;
  cls: RulingClass;
  neverList: boolean; // kept: stakes → nothing preselected, two taps
  deciding: string;
  options: Option[];
  recommended: string | null; // null when the brief names a persona conflict instead
  briefId: string; // `<comment id | description>:<hash of the brief's text>`; a tap is bound to it
  review: string | null; // the newest isolated reviewer's verdict line, when one replied
  newer: number; // top-level comments after the brief (not sheet rulings): read the issue first
};
export type Skipped = { issue: string; title: string; why: string };

export type Tap = {
  issue: string;
  option?: string | null;
  at?: string | null; // ISO UTC, the first tap
  confirmedAt?: string | null; // ISO UTC, the confirming tap (never-list rows)
  briefId?: string | null;
  appliedAt?: string | null; // set by the applying session after the Linear write
};

// ---- reading a brief -----------------------------------------------------------------

const DECIDING = /\*\*Deciding:\*\*\s*(.+)/g;
const OPTIONS_HEAD = /\*\*Options:\*\*/;
// Top-level bullets only: an indented `- (i)` is a sub-point inside an option.
const OPTION_LINE = /^[-*]\s*\(([a-z])\)\s*(.+)$/;
// Any recommendation, however written, to find one outside the options list.
const ANY_RECOMMENDED = /\brecommended\b[^\n]{0,4}:/i;
// A second call written after the options list, however it is worded.
const SECOND_RULING = /\b(second|another|further|smaller|follow-?up)\b[^\n]{0,40}\b(ruling|question|decision|call)s?\b|\bruling inside\b|\*\*Options:\*\*/i;
const SHEET_RULING = /^\*\*Ruled on the ruling sheet\*\*/;
// `**Recommended:**`, `**Recommended**:`, `**Recommended (team):**`, `**recommended** —`, or a
// bare `Recommended:` opening the option.
const RECOMMENDED = /\*\*\s*recommended\b[^*\n]*\*\*\s*[:—-]?|^recommended\s*:/i;
// A brief with no recommendation reads as a row only when it says why (the Conflict Protocol).
const CONFLICT = /\bconflict\b|\bdissent\b|\bdisagree|\bno recommendation\b/i;

// The brief's text, hashed, so an edit in place reads as a new brief (FNV-1a, 32 bits).
export function hashOf(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
// Rounds and design work leave the sheet whatever their brief says (D5).
const ROUND_TITLE = /\bround\s*\d|\bdecision round\b|\brule the\b.*\bbriefs?\b|\b(D|E|R|FR)-?1 to\b|\b\d+ (decisions|rulings|calls|briefs)\b|\(discovery\)/i;

export function findBrief(issue: IssueRead): { id: string; body: string } | null {
  const isBrief = (b: string) => /\*\*Deciding:\*\*/.test(b) && OPTIONS_HEAD.test(b);
  const top = issue.comments
    .filter((c) => !c.parentId && isBrief(c.body))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  if (top.length) return { id: top[0].id, body: top[0].body };
  if (issue.description && isBrief(issue.description)) return { id: 'description', body: issue.description };
  return null;
}

// `stray` counts option-shaped lines after the list ended with a letter the list never had
// (a line that opens "(b) and (d) make…" refers to options, it is not one); `outside` counts
// recommendations after the list, which means a second ruling. Either skips the brief.
export function parseOptions(body: string): { options: Option[]; recommended: string | null; stray: number; outside: number } {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => OPTIONS_HEAD.test(l));
  const options: Option[] = [];
  let recommended: string | null = null;
  let ended = false;
  let stray = 0;
  let outside = 0;
  for (let i = start + 1; i < lines.length; i++) {
    const m = OPTION_LINE.exec(lines[i]);
    if (!ended && !m && options.length && /^\s*(\*\*\w|#{1,6}\s)/.test(lines[i])) ended = true; // the next section
    if (ended) {
      if (m && !options.some((o) => o.key === m[1])) stray++;
      if (ANY_RECOMMENDED.test(lines[i]) || SECOND_RULING.test(lines[i])) outside++;
      continue;
    }
    if (!m) continue; // a blank line or an option's second line stays inside the list
    const rec = RECOMMENDED.test(m[2]);
    const text = m[2].replace(RECOMMENDED, '').trim();
    options.push({ key: m[1], text });
    if (rec) recommended = recommended === null ? m[1] : 'MANY';
  }
  return { options, recommended, stray, outside };
}

export function classOf(reasons: string[], kept: Kept): RulingClass {
  const read = reasons.filter((r) => !/uncertain counts as kept/.test(r));
  const first = (read.find((r) => r.startsWith('stakes:')) ?? read[0] ?? '').toLowerCase();
  if (/clinical/.test(first)) return 'clinical';
  if (/privacy|storage|deletion|export|share/.test(first)) return 'privacy';
  if (/money|pets > \$/.test(first)) return 'money';
  if (/schema|migration/.test(first)) return 'schema';
  if (/app store|legal/.test(first)) return 'app-store';
  if (/irreversible/.test(first)) return 'irreversible';
  if (/deploy|production/.test(first)) return 'deploy';
  if (kept === 'scope') return 'scope';
  return 'unread';
}

export function rowsFrom(issues: IssueRead[]): { rows: Row[]; skipped: Skipped[] } {
  const rows: Row[] = [];
  const skipped: Skipped[] = [];
  const skip = (i: IssueRead, why: string) => skipped.push({ issue: i.id, title: i.title, why });
  for (const i of issues) {
    if (!i.labels.includes(WAITING_LABEL)) { skip(i, `not on the ${WAITING_LABEL} label`); continue; }
    if (i.labels.some((l) => /^gate:\s*design$/i.test(l.trim()))) { skip(i, 'a design call (Gate: design): needs a mock and a conversation'); continue; }
    if (ROUND_TITLE.test(i.title)) { skip(i, 'a round of several rulings, not a single ruling'); continue; }
    const brief = findBrief(i);
    if (!brief) { skip(i, 'no decision brief (Deciding and Options) on the issue'); continue; }
    const decidings = [...brief.body.matchAll(DECIDING)];
    if (decidings.length !== 1) { skip(i, `the brief holds ${decidings.length} rulings, not one`); continue; }
    const { options, recommended, stray, outside } = parseOptions(brief.body);
    if (stray) { skip(i, 'an option sits after the options list ended'); continue; }
    if (outside) { skip(i, 'a recommendation sits outside the options list: a second ruling'); continue; }
    if (options.length < 2 || options.length > 4) { skip(i, `the brief lists ${options.length} options (2 to 4 read)`); continue; }
    if (new Set(options.map((o) => o.key)).size !== options.length) { skip(i, 'two options share a letter'); continue; }
    if (options.some((o, n) => o.key !== 'abcd'[n])) { skip(i, 'the options are not lettered (a), (b), (c), (d) in order'); continue; }
    if (recommended === 'MANY') { skip(i, 'more than one option is marked recommended'); continue; }
    if (recommended === null && !CONFLICT.test(brief.body)) { skip(i, 'no recommendation read, and the brief names no conflict'); continue; }
    const k = keptOf({ labels: i.labels, text: `${i.title}\n${brief.body}` });
    if (k.kept === 'taste') { skip(i, 'a taste call (kept: taste): needs a mock and a conversation'); continue; }
    if (k.kept === 'none') { skip(i, 'a team call (kept: none): never a PM ruling'); continue; }
    const review = i.comments
      .filter((c) => c.parentId === brief.id && /verdict:/i.test(c.body))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    const briefAt = brief.id === 'description' ? '' : (i.comments.find((c) => c.id === brief.id)?.createdAt ?? '');
    const newer = i.comments.filter((c) => !c.parentId && c.id !== brief.id && c.createdAt > briefAt && !SHEET_RULING.test(c.body)).length;
    rows.push({
      issue: i.id,
      title: i.title,
      url: i.url ?? `https://linear.app/projectnyx/issue/${i.id}`,
      kept: k.kept,
      cls: classOf(k.reasons, k.kept),
      neverList: k.kept === 'stakes',
      deciding: decidings[0][1].trim(),
      options,
      recommended,
      briefId: `${brief.id}:${hashOf(brief.body)}`,
      review: review ? (/verdict:\s*([^\n]+)/i.exec(review.body)?.[1].trim() ?? null) : null,
      newer,
    });
  }
  return { rows, skipped };
}

// ---- the gate on every tap ------------------------------------------------------------

export type TapCheck = { ok: true } | { ok: false; why: string };

// Only a scope row rules on one tap. Anything else, a row missing its fields included, is
// held to two: the gate fails closed (uncertain counts as kept).
export const oneTap = (row: Pick<Row, 'kept' | 'neverList'>) => row.neverList === false && row.kept === 'scope';

const iso = (s: string | null | undefined) => typeof s === 'string' && !Number.isNaN(Date.parse(s)) && /Z$|[+-]\d\d:\d\d$/.test(s);

export function checkTap(row: Row, tap: Tap): TapCheck {
  if (tap.issue !== row.issue) return { ok: false, why: `the tap names ${tap.issue}, the row ${row.issue}` };
  if (!tap.option) return { ok: false, why: 'no option chosen' };
  if (!row.options.some((o) => o.key === tap.option)) return { ok: false, why: `option (${tap.option}) is not one the brief offers` };
  if (!iso(tap.at)) return { ok: false, why: 'the tap has no readable time' };
  if (tap.briefId !== row.briefId) return { ok: false, why: 'the brief changed after the tap; ask again' };
  if (!oneTap(row)) {
    if (!iso(tap.confirmedAt)) return { ok: false, why: 'a never-list row needs a confirming tap' };
    if (Date.parse(tap.confirmedAt as string) <= Date.parse(tap.at as string)) return { ok: false, why: 'the confirm is not after the choice' };
  }
  return { ok: true };
}

// ---- the writes a sitting makes -------------------------------------------------------

// `marker` is a line every comment carries: before writing, the session looks for it in the
// issue's comments and skips a comment already there (alreadyWritten), so a sitting that
// died between the comment and `appliedAt` never posts the ruling twice.
export type Write = { issue: string; marker: string; comment: string; removeLabels: string[] };

export const markerOf = (tap: Pick<Tap, 'issue' | 'option' | 'at' | 'briefId'>) => `Tap: ${tap.issue} (${tap.option}) at ${tap.at} on brief ${tap.briefId}`;
export const alreadyWritten = (comments: { body: string }[], w: Pick<Write, 'marker'>) => comments.some((c) => c.body.includes(w.marker));
export type Plan = { writes: Write[]; refused: { issue: string; why: string }[]; untapped: string[]; applied: string[] };

export function commentFor(row: Row, tap: Tap): string {
  const opt = row.options.find((o) => o.key === tap.option) as Option;
  const agreed =
    row.recommended === null
      ? 'The brief named a conflict and recommended nothing.'
      : row.recommended === tap.option
        ? `This is the team's recommendation, (${row.recommended}).`
        : `The team recommended (${row.recommended}); this ruling differs.`;
  const how = !oneTap(row) ? `chosen ${tap.at}, confirmed ${tap.confirmedAt} (a never-list row: two taps, nothing preselected)` : `tapped ${tap.at}`;
  return [
    '**Ruled on the ruling sheet** ([CUL-2878](https://linear.app/projectnyx/issue/CUL-2878))',
    '',
    `**Deciding:** ${row.deciding}`,
    '',
    `> (${opt.key}) ${opt.text}`,
    '',
    `The PM's tap: ${how}. ${agreed}`,
    `Class: ${row.cls}. A tap counts as the PM's ruling (D5, [CUL-2854](https://linear.app/projectnyx/issue/CUL-2854)).`,
    '',
    markerOf(tap),
  ].join('\n');
}

export function planWrites(rows: Row[], taps: Tap[]): Plan {
  const byIssue = new Map(rows.map((r) => [r.issue, r]));
  const plan: Plan = { writes: [], refused: [], untapped: [], applied: [] };
  const seen = new Set<string>();
  for (const t of taps) {
    if (seen.has(t.issue)) { plan.refused.push({ issue: t.issue, why: 'two taps for one issue' }); continue; }
    seen.add(t.issue);
    const row = byIssue.get(t.issue);
    if (!row) { plan.refused.push({ issue: t.issue, why: 'no row on this sitting' }); continue; }
    const c = checkTap(row, t);
    if (!c.ok) { plan.refused.push({ issue: t.issue, why: c.why }); continue; }
    if (t.appliedAt) { plan.applied.push(t.issue); continue; }
    plan.writes.push({ issue: row.issue, marker: markerOf(t), comment: commentFor(row, t), removeLabels: [WAITING_LABEL] });
  }
  for (const r of rows) if (!seen.has(r.issue)) plan.untapped.push(r.issue);
  return plan;
}

// ---- the check against Linear, just before a write --------------------------------------

// The rows a sitting was seeded with can go stale: the brief edited or replaced, the issue
// ruled elsewhere and taken off the label, or a stored row's flags edited on the page. So
// the session re-reads each issue just before writing it and plans against rows rebuilt
// from that read. A tap whose brief no longer matches, on an issue that is no longer a
// single ruling on the label, is refused; the class and the two-tap rule come from the
// fresh read, never from the stored row.
export function planFromFresh(fresh: IssueRead[], taps: Tap[]): Plan & { skipped: Skipped[] } {
  const { rows, skipped } = rowsFrom(fresh);
  const ids = new Set(fresh.map((f) => f.id));
  const plan = planWrites(rows, taps.filter((t) => ids.has(t.issue)));
  const why = new Map(skipped.map((s) => [s.issue, s.why]));
  plan.refused = plan.refused.map((r) => (why.has(r.issue) ? { issue: r.issue, why: `no longer a single ruling: ${why.get(r.issue)}` } : r));
  for (const t of taps) if (!ids.has(t.issue)) plan.refused.push({ issue: t.issue, why: 'not re-read before the write' });
  plan.untapped = [];
  return { ...plan, skipped };
}

// ---- agreement by class (PR-26 reads it) ----------------------------------------------

export type Agreement = { cls: RulingClass; agreed: number; ruled: number; rate: number | null };

export function agreement(rows: Row[], taps: Tap[]): Agreement[] {
  const byIssue = new Map(rows.map((r) => [r.issue, r]));
  const acc = new Map<RulingClass, { agreed: number; ruled: number }>();
  for (const t of taps) {
    const row = byIssue.get(t.issue);
    if (!row || row.recommended === null || !checkTap(row, t).ok) continue; // a refused tap is no ruling
    const a = acc.get(row.cls) ?? { agreed: 0, ruled: 0 };
    a.ruled++;
    if (t.option === row.recommended) a.agreed++;
    acc.set(row.cls, a);
  }
  return [...acc.entries()]
    .map(([cls, a]) => ({ cls, ...a, rate: a.ruled ? a.agreed / a.ruled : null }))
    .sort((x, y) => x.cls.localeCompare(y.cls));
}
