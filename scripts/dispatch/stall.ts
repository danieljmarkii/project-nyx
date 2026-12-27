// A child whose PR is green and mergeable while its session sits idle (CUL-1623). Pure.
//
// WHY. #1084's child opened its PR at 17:26:55Z and was subscribed to it. The first check
// suite to finish (migration-numbers, 17:28:11Z) woke it; it saw CI still queued, ended its
// turn saying "CI's result will wake this session", and the main suite's green at 17:37:37Z
// never woke it. A turn that ends mid-CI is neither a stop nor a last act, so it sent the
// dispatcher nothing, and the PR sat green for 76 minutes until the 90-minute check-in found
// it. A subscription is one wake path, not a guarantee; this module is the other one: the
// dispatcher reads the facts and sends the stalled child a facts-only note.

import type { Checks } from '../steward/checks.ts';
import type { Launch, PrFact, SessionBucket } from './plan.ts';

// Which checks hold a merge is one rule, shared with the merge step (CUL-3367, R1).
export { checksOf, REQUIRED_CHECKS, type CheckRun, type Checks } from '../steward/checks.ts';

// Minutes a green PR waits before it counts as stalled, so a subscription wake already on
// its way is not raced by a note.
export const STALL_GRACE_MIN = 10;

// How far out the dispatcher arms its check-in while a child idles on running checks (a
// child no longer stops for CI, CUL-2869: its PR subscription wakes it): the repo's CI takes about ten minutes, so 90 would leave
// a green PR waiting the whole gap #1084 waited.
export const CI_WAIT_CHECK_IN_MIN = 20;

// What a child sent the dispatcher, read from the dispatcher's own transcript.
export type Wake = { session: string; kind: 'stopped' | 'merged' | 'done'; reason?: string; at: string };
// A note the dispatcher already sent, so one head commit is noted once.
export type Note = { session: string; sha: string; at: string };

export type ChildPr = PrFact & { headSha?: string; checks?: Checks };

export type StallInput = {
  now: string;
  alias: string;
  launches: Launch[];
  prs: ChildPr[];
  sessions: Record<string, SessionBucket>;
  parked: number[]; // PR numbers the plan parked: a merge gate or a migration holds them, and they have their own note
  wakes: Wake[]; // required: an unread wake list would make every waiting child look unheld
  notes: Note[];
  // CUL-2992: rows over the findings cap (findingsCap.ts). A stalled one gets no note until
  // its findings are folded into one class issue: the note is held, and says so.
  overCap?: string[];
};

export type Stall = {
  row: string; // `PR-23a`, or the issue id for a `--row` launch
  session: string;
  pr: number;
  // stalled → send the note; ci-wait → idle while checks run, keep a check-in near
  kind: 'stalled' | 'ci-wait';
  note?: string; // the facts-only text, absent when this head was already noted
  notedAt?: string;
  heldBy?: string; // the note is held, and why
};

const IDLE: SessionBucket[] = ['review_ready', 'blocked', 'completed'];
// The exact reason the prompt fixes; a PM-waiting reason that merely mentions CI holds.
export const CI_WAIT = /^waiting on CI\.?$/i;
const ms = (t: string) => new Date(t).getTime();

// The child's own word decides whether the dispatcher may touch it: a terminal wake ends it;
// a stop holds it unless the stop is a CI wait, or the branch moved after the stop (the PM
// answered and the child built on, so the stop it already spent is over).
function heldByWake(session: string, pr: ChildPr, wakes: Wake[]): boolean {
  const own = wakes.filter((w) => w.session === session).sort((a, b) => ms(b.at) - ms(a.at));
  const last = own[0];
  if (!last) return false;
  if (last.kind !== 'stopped') return true;
  if (CI_WAIT.test((last.reason ?? '').trim())) return false;
  return !(pr.lastCommitAt && ms(pr.lastCommitAt) > ms(last.at));
}

export function rowLabel(l: Pick<Launch, 'row'>): string {
  return /^CUL-\d+$/.test(l.row) ? l.row : `PR-${l.row}`;
}

// Facts only (§ Authority): what GitHub and the session list say, never a word of approval.
// One line, the row second: the relay rule refuses any other shape, and it refused this one
// from the day it shipped (CUL-1616, 2026-10-07) until CUL-3367, which drives this text
// through it (guards/productionGate.test.ts).
export function noteText(row: string, pr: ChildPr): string {
  const sha = pr.headSha ? ` at ${pr.headSha.slice(0, 7)}` : '';
  // GitHub gives up on a Mac without a word to anyone, so this is the only way the session hears.
  const state = pr.checks?.state === 'unsure'
    ? `the simulator run its native change waits for ended without a pass at ${pr.checks.doneAt ?? 'an unknown time'}, the other checks that count passed`
    : `every check that counts passed (the last at ${pr.checks?.doneAt ?? 'unknown'}), GitHub reports it mergeable`;
  return `/dispatch note · ${row} · #${pr.number}${sha}: ${state}, and this session is idle.`;
}

export function findStalls(input: StallInput): Stall[] {
  const now = ms(input.now);
  const out: Stall[] = [];
  const seen = new Set<string>();
  const launches = input.launches.filter((l) => l.project === input.alias && l.session && l.branch).sort((a, b) => ms(b.at) - ms(a.at));
  for (const l of launches) {
    const session = l.session!;
    if (seen.has(session)) continue;
    seen.add(session);
    const pr = input.prs.find((p) => p.state === 'open' && p.headRef === l.branch);
    if (!pr || input.parked.includes(pr.number)) continue;
    if (!IDLE.includes(input.sessions[session] ?? 'gone')) continue;
    if (heldByWake(session, pr, input.wakes)) continue;
    const row = rowLabel(l);
    if (pr.checks?.state === 'pending') {
      out.push({ row, session, pr: pr.number, kind: 'ci-wait' });
      continue;
    }
    // No head sha read → no once-per-head record, so nothing is sent (it would re-send every run).
    const unsure = pr.checks?.state === 'unsure';
    if (!unsure && (pr.checks?.state !== 'success' || pr.mergeable !== true)) continue;
    if (!pr.checks?.doneAt || !pr.headSha) continue;
    if (now - ms(pr.checks.doneAt) < STALL_GRACE_MIN * 60_000) continue;
    if (input.overCap?.includes(row)) {
      out.push({ row, session, pr: pr.number, kind: 'stalled', heldBy: 'over the findings cap: fold its findings into one class issue first' });
      continue;
    }
    // A Mac is asked for three times on one head, so each run that ends gets its own note.
    const noted = input.notes.find((n) => n.session === session && n.sha === pr.headSha && !(unsure && ms(pr.checks!.doneAt!) > ms(n.at)));
    out.push({ row, session, pr: pr.number, kind: 'stalled', ...(noted ? { notedAt: noted.at } : { note: noteText(row, pr) }) });
  }
  return out;
}

// Whose move each open pull request of this project's own sessions is, by that session's last word.
// `going`: it is at work, or waits for its checks (above). Else it is the PM's: the session stopped
// for them, ended leaving the merge to them, or is gone. One the branch has moved past is over.
export type PrMove = { row: string; pr: number; going: boolean; reason?: string };
export function movesOf(i: Pick<StallInput, 'alias' | 'launches' | 'prs' | 'wakes' | 'sessions'>): PrMove[] {
  const own = i.launches.filter((l) => l.project === i.alias && l.session && l.branch).sort((a, b) => ms(b.at) - ms(a.at));
  return i.prs.filter((p) => p.state === 'open').flatMap((pr): PrMove[] => {
    const l = own.find((x) => x.branch === pr.headRef);
    if (!l) return [];
    const is = { row: rowLabel(l), pr: pr.number };
    const last = i.wakes.filter((w) => w.session === l.session).sort((a, b) => ms(b.at) - ms(a.at))[0];
    if (last && last.kind !== 'merged' && heldByWake(l.session!, pr, i.wakes)) return [{ ...is, going: false, ...(last.reason ? { reason: last.reason } : {}) }];
    const bucket = i.sessions[l.session!] ?? 'gone';
    return [bucket === 'gone' || bucket === 'failed' ? { ...is, going: false, reason: 'its session has ended' } : { ...is, going: true }];
  });
}
