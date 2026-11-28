// The stateless dispatcher (D9 on CUL-2854, CUL-2881). A scheduled task starts a fresh
// session per merged PR, and a daily reconcile task starts one more; each runs this, launches
// what it returns, posts one status update and exits. No session stays open between merges.
//
// WHY A SEPARATE, NARROW DECISION. This is unattended launch authority: nobody types in the
// session that launches. So it may launch exactly one class of row, the class the PM already
// confirmed in writing (the newest `Auto:` line, which only `go project` or a typed `go`
// writes), and it reads every other rule through `planDispatch`, the same code an
// interactive run uses. Everything else (a pick, `go`, `fix`, a queued or gated row) is
// listed as skipped and waits for the PM's interactive dispatcher.
//
// ONE LAUNCH PER MERGE EVENT. Two merges a minute apart fire two sessions that read the same
// page. The plan already holds a row with a live claim or a recorded launch, so a repeated
// or late event finds nothing to do; the window between two reads and two claims is closed
// by `claimWinner`: each run posts its pre-claim, re-reads the issue's claims, and launches
// only when its own is the earliest live one. A loser deletes its claim and launches nothing.
//
// DROPPED EVENTS. The merge trigger is a research preview that drops events over an hourly
// cap. The reconcile run is the same decision with no event: whatever a dropped merge would
// have launched is still ready, auto and unlaunched, so it launches then. Merges outside the
// PM's daytime defer to it too (the 07:31 run), which is what step 9.2's overnight check-in
// used to do.
//
// Pure: the clock, the claims and the plan are arguments.

import { autoEligible, planDispatch, type ClaimFact, type Plan, type PlanInput } from './plan.ts';
import type { RowId } from './page.ts';

export type FreshEvent = { kind: 'merge'; pr: number } | { kind: 'reconcile' };

export type FreshResult = {
  alias: string;
  event: FreshEvent;
  launch: RowId[]; // rank order
  deferred: RowId[]; // would launch, but a merge landed outside the PM's daytime
  skipped: { row: RowId; why: string }[]; // proposed now, not launched unattended
  refused?: string; // the event itself is not one to act on
};

// The flags an `auto` row may carry and still launch (dispatch.md step 6).
const AUTO_FLAGS = /^(needs a sub-issue|merge gate: |waits for your merge)/;

export const DAY_START_HOUR = 7; // 07:00 America/Chicago
export const DAY_END_HOUR = 22; // 22:00
const ZONE = 'America/Chicago';

export function chicagoHour(iso: string): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso));
  return Number(h) % 24;
}

export function isDaytime(iso: string): boolean {
  const h = chicagoHour(iso);
  return h >= DAY_START_HOUR && h < DAY_END_HOUR;
}

// Why a proposed row does not launch unattended; undefined when it does.
export function whyNotAuto(plan: Plan, row: RowId, firstDispatch: boolean): string | undefined {
  const v = plan.verdicts.find((x) => x.row === row);
  if (!v) return 'not on the page';
  const pageRow = plan.page.rows.find((r) => r.id === row);
  if (firstDispatch) return "the project's first dispatch: a session the PM opened launches it";
  if (!v.onPath) return 'off the Done means path';
  if (!pageRow?.auto) return 'not marked auto: the PM picks it';
  if (!plan.autoRows.includes(row)) return 'auto marker unconfirmed (not on the Auto: line): the PM types go once';
  if (!autoEligible(v.gate)) return `not auto-eligible (${[...v.gate.planGated, ...v.gate.privileged.map((s) => `privileged: "${s}"`)].join(', ') || v.gate.mode.toLowerCase()})`;
  const bad = v.flags.filter((f) => !AUTO_FLAGS.test(f));
  if (bad.length) return `flagged: ${bad.join(' · ')}`;
  return undefined;
}

export function freshDispatch(input: PlanInput, event: FreshEvent, plan: Plan = planDispatch(input)): FreshResult {
  const base = { alias: plan.alias, event, launch: [] as RowId[], deferred: [] as RowId[], skipped: [] as { row: RowId; why: string }[] };
  if (event.kind === 'merge') {
    const pr = input.prs.find((p) => p.number === event.pr);
    if (!pr || pr.state !== 'merged') return { ...base, refused: `#${event.pr} is not merged in the facts: nothing to act on` };
  }
  const first = !!input.project.firstDispatch;
  const night = event.kind === 'merge' && !isDaytime(input.now);
  for (const row of plan.proposal) {
    const why = whyNotAuto(plan, row, first);
    if (why) base.skipped.push({ row, why });
    else if (night) base.deferred.push(row);
    else base.launch.push(row);
  }
  return base;
}

// The lock that makes it one launch per merge event. After posting its pre-claim, a run
// re-reads the issue's claims: it launches only if its own claim is the earliest live one
// (unreleased, under a day old), ties broken by branch name so both runs agree.
export function claimWinner(claims: ClaimFact[], issue: string, branch: string, now: string): boolean {
  const live = claims
    .filter((c) => c.issue === issue && !c.released && new Date(now).getTime() - new Date(c.at).getTime() < 24 * 3600 * 1000)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime() || a.branch.localeCompare(b.branch));
  return live.length > 0 && live[0].branch === branch;
}

export function renderFresh(r: FreshResult): string {
  const rows = (xs: RowId[]) => (xs.length ? xs.map((x) => `PR-${x}`).join(', ') : 'none');
  const fired = r.event.kind === 'merge' ? `merge #${r.event.pr}` : 'reconcile';
  const out = [`/dispatch fresh · ${r.alias} · fired by ${fired}`];
  if (r.refused) {
    out.push(`Refused: ${r.refused}`);
    return out.join('\n');
  }
  out.push(`Launch (auto, unattended): ${rows(r.launch)}`);
  out.push(`Deferred to the 07:31 reconcile (merged outside 07:00 to 22:00 America/Chicago): ${rows(r.deferred)}`);
  out.push(`Skipped (the PM's interactive dispatcher launches these): ${r.skipped.length ? '' : 'none'}`);
  for (const s of r.skipped) out.push(` PR-${s.row} — ${s.why}`);
  out.push(`Fired by: ${fired}`);
  return out.join('\n');
}
