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
// Past this long after the last commit, checks that have not finished are not on their way: GitHub
// can leave one queued for ever, or never start it.
export const CHECKS_DUE_HOURS = 2;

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
  // stalled → send the note, or where one just went out its session has until `at` to act on it;
  // ci-wait → idle while its checks run, so a look is near; soon → a note is due `at`, unless its
  // own wake comes first; stuck → nothing dispatch does ends it; unread → the facts lack what says
  // which of these it is
  kind: 'stalled' | 'ci-wait' | 'soon' | 'stuck' | 'unread';
  note?: string; // the facts-only text, absent when this head was already noted
  notedAt?: string;
  heldBy?: string; // the note is held, and why
  parked?: true; // no note goes out for it: once its checks are over it is the PM's
  at?: string;
  why?: string; // what is wrong with it or was not read, where no note says it
};

const IDLE: SessionBucket[] = ['review_ready', 'blocked', 'completed'];
// The exact reason the prompt fixes; a PM-waiting reason that merely mentions CI holds.
export const CI_WAIT = /^waiting on CI\.?$/i;
const ms = (t: string) => new Date(t).getTime();

// The child's own word decides whether the dispatcher may touch it: a terminal wake ends it;
// a stop holds it unless the stop is a CI wait, or the branch moved after the stop (the PM
// answered and the child built on, so the stop it already spent is over). A merge it told of was
// another pull request's: this one is open.
function heldByWake(session: string, pr: ChildPr, wakes: Wake[]): boolean {
  const own = wakes.filter((w) => w.session === session).sort((a, b) => ms(b.at) - ms(a.at));
  const last = own[0];
  if (!last || last.kind === 'merged') return false;
  if (last.kind === 'done') return true;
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
  const ended = pr.checks?.doneAt ?? 'an unknown time';
  const state =
    pr.mergeable === false ? 'GitHub reports it in conflict with main'
    : pr.checks?.state === 'failure' ? `a check that counts failed at ${ended}`
    // GitHub gives up on a Mac without a word to anyone, so this is the only way the session hears.
    : pr.checks?.state === 'unsure' ? `the simulator run its native change waits for ended without a pass at ${ended}, the other checks that count passed`
    : `every check that counts passed (the last at ${ended}), GitHub reports it mergeable`;
  return `/dispatch note · ${row} · #${pr.number}${sha}: ${state}, and this session is idle.`;
}

// What the pull request of an idle session shows: what ended, when, and what is wrong with it. What
// nobody read is said too: left out, it reads as a session that waits for nothing.
type Shows = Pick<Stall, 'kind' | 'at' | 'why'>;
function shows(pr: ChildPr, i: Pick<StallInput, 'now' | 'prs'>): Shows {
  const overdue = (t: string) => ms(i.now) - ms(t) >= CHECKS_DUE_HOURS * 3_600_000;
  const graceFrom = (t: string) => new Date(ms(t) + STALL_GRACE_MIN * 60_000).toISOString();
  const pushed = pr.lastCommitAt ?? pr.createdAt;
  // One run again on the same commit counts from its own start.
  const began = ms(pr.checks?.since ?? pushed) > ms(pushed) ? pr.checks!.since! : pushed;
  // In conflict with main it has no check to wait for: GitHub starts none before that is settled.
  const conflict = pr.mergeable === false;
  const checks = pr.checks?.state;
  if (!conflict) {
    if (!checks) return { kind: 'unread', why: 'its checks were not read (`checkRuns`)' };
    if (checks === 'pending') return overdue(began) ? { kind: 'stuck', why: `its checks have not finished in ${CHECKS_DUE_HOURS} hours` } : { kind: 'ci-wait' };
    if (checks === 'success' && pr.mergeable === undefined) return { kind: 'unread', why: 'whether it can merge was not read (`mergeable`)' };
    // GitHub forgets this at every merge on main and works it out when somebody asks, so the next
    // read has it: hours on, that first ask is this read, made again now and never the PM's to answer.
    if (checks === 'success' && pr.mergeable !== true) return overdue(pr.checks!.doneAt ?? pushed) ? { kind: 'unread', why: 'GitHub had not worked out whether it can merge when it was asked, and has by the next read (`mergeable`)' } : { kind: 'soon', at: graceFrom(i.now), why: 'GitHub has not said yet whether it can merge' };
  }
  // A conflict comes with a push here or a merge on main, whichever was last.
  const at = conflict ? [pushed, ...i.prs.flatMap((p) => (p.state === 'merged' ? p.mergedAt ?? [] : []))].sort((a, b) => ms(b) - ms(a))[0] : pr.checks!.doneAt ?? pushed;
  const why = conflict ? 'it conflicts with main' : checks === 'failure' ? 'its checks failed' : checks === 'unsure' ? 'the simulator run its native change waits for ended without a pass' : undefined;
  return { ...(ms(graceFrom(at)) > ms(i.now) ? { kind: 'soon', at: graceFrom(at) } : { kind: 'stalled', at }), ...(why ? { why } : {}) };
}

export function findStalls(input: StallInput): Stall[] {
  const out: Stall[] = [];
  const seen = new Set<string>();
  const launches = input.launches.filter((l) => l.project === input.alias && l.session && l.branch).sort((a, b) => ms(b.at) - ms(a.at));
  for (const l of launches) {
    const session = l.session!;
    if (seen.has(session)) continue;
    seen.add(session);
    const pr = input.prs.find((p) => p.state === 'open' && p.headRef === l.branch);
    if (!pr) continue;
    if (!IDLE.includes(input.sessions[session] ?? 'gone')) continue;
    if (heldByWake(session, pr, input.wakes)) continue;
    // No head sha read → no once-per-head record, so nothing is sent (it would re-send every run).
    const shown = shows(pr, input);
    const parked = input.parked.includes(pr.number);
    // What a parked one waits for is known, but a database change's word is asked for only once GitHub says it can merge.
    const asks = shown.kind === 'unread' && !!pr.checks && !!pr.files?.some((f) => /^supabase\/migrations\/\d/.test(f));
    if (parked && shown.kind !== 'ci-wait' && shown.kind !== 'soon' && !asks) continue;
    const read: Shows = shown.kind === 'stalled' && !pr.headSha ? { kind: 'unread', why: 'its head commit was not read (`headShas`)' } : shown;
    const is = { row: rowLabel(l), session, pr: pr.number };
    if (read.kind !== 'stalled') {
      out.push({ ...is, ...read, ...(parked ? { parked } : {}) });
      continue;
    }
    if (input.overCap?.includes(is.row)) {
      out.push({ ...is, kind: 'stalled', heldBy: 'over the findings cap: fold its findings into one class issue first' });
      continue;
    }
    // Checks are run again on one head, and a Mac is asked for three times, so each time they end
    // short of a failure gets its own note. A note prints seven letters of its commit, and may be
    // written down by those.
    const again = pr.mergeable !== false && pr.checks?.state !== 'failure';
    const noted = input.notes.find((n) => n.session === session && `${n.sha}`.slice(0, 7) === pr.headSha!.slice(0, 7) && !(again && ms(read.at!) > ms(n.at)));
    const until = ms(noted?.at ?? '') + CI_WAIT_CHECK_IN_MIN * 60_000;
    out.push({ ...is, kind: 'stalled', ...(noted ? { notedAt: noted.at || 'an unknown time', ...(until > ms(input.now) ? { at: new Date(until).toISOString() } : {}) } : { note: noteText(is.row, pr) }) });
  }
  return out;
}

// Whose move each open pull request of this project's own sessions is, by that session's last word.
// `going`: it is at work, or waits for its checks or a note (above), or nobody read its checks. Else
// it is the PM's: the session stopped for them, ended leaving the merge to them, waits for an answer,
// is gone, or sits idle where nothing here moves it (a parked one gets no note). One the branch has
// moved past is over. `reason`: none when it is green and only its merge is left. `conflict`: main moved
// since the session said so. A parked one nobody could read is left out, and is listed as what it is.
export type PrMove = { row: string; pr: number; going: boolean; reason?: string; conflict?: true };
export function movesOf(i: StallInput): PrMove[] {
  const noted = new Set(findStalls(i).flatMap((s) => (s.notedAt && !s.at ? s.pr : [])));
  const own = i.launches.filter((l) => l.project === i.alias && l.session && l.branch).sort((a, b) => ms(b.at) - ms(a.at));
  return i.prs.filter((p) => p.state === 'open').flatMap((pr): PrMove[] => {
    const l = own.find((x) => x.branch === pr.headRef);
    if (!l) return [];
    const is = { row: rowLabel(l), pr: pr.number };
    const conflict = (said = '') => (pr.mergeable === false && !/\bconflicts?\b/i.test(said) ? { conflict: true as const } : {});
    const theirs = (reason?: string): PrMove[] => [{ ...is, going: false, ...(reason ? { reason } : {}), ...conflict(reason) }];
    const last = i.wakes.filter((w) => w.session === l.session).sort((a, b) => ms(b.at) - ms(a.at))[0];
    if (last && heldByWake(l.session!, pr, i.wakes)) return theirs(last.reason);
    const bucket = i.sessions[l.session!] ?? 'gone';
    if (bucket === 'gone' || bucket === 'failed') return theirs('its session has ended');
    if (bucket === 'blocked') return theirs('its session waits for an answer');
    if (bucket === 'working') return [{ ...is, going: true }];
    const parked = i.parked.includes(pr.number);
    const read = shows(pr, i);
    if (parked && read.kind === 'unread') return [];
    if (read.kind !== 'stuck' && !(read.kind === 'stalled' && (parked || noted.has(pr.number)))) return [{ ...is, going: true }];
    const why = read.why ?? (pr.draft ? 'it is still a draft' : undefined);
    return theirs(why && `${why}, and its session is idle`);
  });
}
