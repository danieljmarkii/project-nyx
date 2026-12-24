// The weekly digest of team calls (CUL-2886): the week's calls by class, each with the option
// not taken, and the reversals. A class the PM reversed on over 10% of calls across four
// weeks goes back to kept (scripts/kept/kept.ts holds that rule).
//
// Moved out of the retired weekly.ts unchanged when the grooming pass was rebuilt (CUL-3355).
// Pure: no I/O, no clock.

import { classesBackToKept, teamCallClass, type TeamCall, type TeamCallClass } from '../kept/kept.ts';

export const DIGEST_DAYS = 7;
const DAY = 86_400_000;

export interface Comment {
  body: string;
  createdAt: string;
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

export interface DigestFacts {
  now: string;
  /** Every `**Team call**` comment of the last four weeks. */
  teamCalls: TeamCallFact[];
}

// ── The weekly digest of team calls ─────────────────────────────────────────────────────────

/** A reply carrying a signature line (`— Engineer lens, …`, `— session …`, `— /dispatch, …`) is an
 *  agent's; any other later reply is the PM's, and reverses the call. Blind spot: a PM reply
 *  whose LAST line opens with an em dash reads as an agent's. */
const AGENT_SIGNED = /^\s*—\s*\S/;
/** Mid-line, as the skill's own example signs: `… — Product Owner lens, grooming pass 2026-10-23`. */
const SIGNED_INLINE = /\s—\s[^—\n]*\b(?:lens|session|grooming (?:pass|run)|\/dispatch)\b[^—\n]*$/;
export const signedByAgent = (body: string): boolean => {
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

export function renderDigest(f: DigestFacts): string {
  const t = Date.parse(f.now);
  const calls = f.teamCalls.filter((c) => Date.parse(c.at) <= t && Date.parse(c.at) > t - 4 * DIGEST_DAYS * DAY);
  const week = calls.filter((c) => Date.parse(c.at) > t - DIGEST_DAYS * DAY);
  const cls = (c: TeamCallFact): TeamCallClass => teamCallClass({ labels: c.labels, files: c.files, text: c.body });
  const lines = [
    `**Team calls, week to ${f.now.slice(0, 10)}** — ${week.length} logged, ${week.filter(isReversed).length} reversed. A PM reply under a call reverses it.`,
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
  lines.push('', `— Product Owner lens, grooming run ${f.now.slice(0, 10)}`);
  return lines.join('\n');
}
