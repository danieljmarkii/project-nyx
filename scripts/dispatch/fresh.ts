// The stateless dispatcher (D9 on CUL-2854, CUL-2881). A scheduled task starts a fresh
// session per merged PR, and a daily reconcile task starts one more; each runs this, launches
// what it returns, posts one status update and exits. No session stays open between merges.
//
// WHY A SEPARATE, NARROW DECISION. This is unattended launch authority: nobody types in the
// session that launches. So it may launch exactly one class of row, the class the PM already
// confirmed in writing (the newest `Auto:` line, which only the PM's typed `auto <rows>`
// writes, each row backed by the PM's typed turn on its `Auto proof:` line), and it reads every other rule through `planDispatch`, the same code an
// interactive run uses. Everything else (a pick, `go`, `fix`, a queued or gated row) is
// listed as skipped and waits for the PM's interactive dispatcher.
//
// ONE LAUNCH PER MERGE EVENT. Two merges a minute apart fire two sessions that read the same
// page. The plan already holds a row with a live claim, and this holds any row launched
// before, so a repeated or late event finds nothing to do; the window between two reads and
// two claims is closed by `claimWinner`: each run posts its pre-claim, re-reads EVERY claim
// comment on the issue (not the newest-per-issue fact the plan reads), and launches only
// when its own comment is the earliest live one. A loser deletes its claim and launches
// nothing. Anything that needs a write besides the claim and the launch (a sub-issue, a
// relaunch, an issue no longer open) is left to the PM's dispatcher: fail closed.
//
// DROPPED EVENTS. The merge trigger is a research preview that drops events over an hourly
// cap. The reconcile run is the same decision with no event: whatever a dropped merge would
// have launched is still ready, auto and unlaunched, so it launches then. Nothing launches
// outside the PM's daytime, a misfired reconcile included; a night merge defers to the 07:31
// run, which is what step 9.2's overnight check-in used to do.
//
// Pure: the clock, the claims and the plan are arguments.

import { autoEligible, planDispatch, type ClaimFact, type Plan, type PlanInput } from './plan.ts';
import { aliasOf, normRow, parsePage, slugOf, type RowId } from './page.ts';
import { WAITING_ON_PM } from './sort.ts';
import { parseAutoProof, type AutoProof } from './status.ts';

// One `get_event` result's event (`ccr.data[0]`), copied verbatim into the facts.
export type RawEvent = {
  created_at?: string;
  user?: {
    uuid?: string;
    internal_anthropic_catchall?: {
      client_platform?: string;
      inbound_origin?: string;
      text_not_typed?: boolean;
      isSynthetic?: boolean;
      session_id?: string;
      message?: { role?: string; content?: unknown };
    };
  };
};

// `autoProof`: the newest update's `Auto proof:` line, carried unchanged. `events`: the
// `get_event` read of every event it names. `openers`: per session a proof names, its user
// events from its first (`list_events` kinds user, paged back until has_more is false),
// oldest first: the first typed one shows whose dispatcher the session is (CUL-2927).
// `projects`: every project in the workspace, any state (`list_projects`), name and page.
export type FreshInput = PlanInput & { autoProof?: string; events?: RawEvent[]; openers?: Record<string, RawEvent[]>; projects?: { name: string; description: string }[] };

// The clients a person types in. Measured 2026-11-29: the PM's typed `go` in the dispatcher
// carried `client_platform: web_claude_ai` and no `inbound_origin`; a seeded prompt carried
// `claude_code_mcp_seed`, `inbound_origin: mcp_create_session` and `text_not_typed: true`.
// Measured 2026-12-06 (CUL-2927): a fresh-session scheduled task's seed carries
// `scheduled_trigger`, `inbound_origin: trigger_fire`; its preamble `isSynthetic: true`.
// An unlisted client refuses, loud: widen this list only on a measured typed turn.
export const TYPED_CLIENTS = ['web_claude_ai'];

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b) => (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join(' ');
  return '';
}

// The PM's standing-auto word; a pick is `go`, and the two never share one.
export const AUTO_WORD = 'auto';

function tokensOf(content: unknown): string[] {
  return textOf(content).trim().toLowerCase().replace(/[.!]+$/, '').split(/[\s,]+/).filter(Boolean);
}

// Does the typed text confirm this row as standing auto? Only `auto` naming it (CUL-2927,
// B3): a pick is `go 02`, and a word both share would let any past pick, a refused one
// included, prove standing launch authority. The text is only `auto`, row tokens and `CUL-`
// ids; any other word (`auto 33, not 34`) confirms nothing, and a bare `auto` names no row.
export function goConfirms(content: unknown, row: RowId): boolean {
  const tokens = tokensOf(content);
  if (tokens[0] !== AUTO_WORD) return false;
  const named: RowId[] = [];
  for (const t of tokens) {
    if (t === AUTO_WORD || /^cul-\d+$/.test(t)) continue;
    const m = /^(?:pr-)?(\d{2}[a-z]?)$/.exec(t);
    if (!m) return false;
    named.push(normRow(m[1]));
  }
  return named.includes(row);
}

// Why this event is not a turn the PM typed in `session`; undefined when it is. The stamp is
// the platform's, which no session can write.
function whyNotTyped(ev: RawEvent, session: string): string | undefined {
  const c = ev.user?.internal_anthropic_catchall;
  if (!c || c.message?.role !== 'user') return 'is not a user turn';
  if (c.inbound_origin !== undefined || c.text_not_typed === true || c.isSynthetic === true)
    return `was not typed (${c.inbound_origin ?? (c.text_not_typed ? 'text_not_typed' : 'isSynthetic')})`;
  if (!TYPED_CLIENTS.includes(c.client_platform ?? '')) return `came from ${c.client_platform ?? 'no client'}, not a typed client`;
  if (c.session_id !== session) return `is in ${c.session_id ?? 'no session'}, not ${session}`;
  return undefined;
}

// The text a typed `/dispatch <args>` turn carries, raw or as Claude Code's expanded command.
function dispatchArgs(content: unknown): string | undefined {
  const text = textOf(content).trim();
  const tag = /^(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/dispatch<\/command-name>\s*<command-args>([^<]*)<\/command-args>$/.exec(text);
  if (tag) return tag[1].trim();
  const raw = /^\/dispatch(?:\s+([\s\S]*))?$/.exec(text);
  return raw ? (raw[1] ?? '').trim() : undefined;
}

// B2 (CUL-2927): the proof session must be THIS project's dispatcher, the one the PM opened
// with `/dispatch <alias>` as its first typed turn; an `auto 02` typed in another project's
// dispatcher (or any other session) confirms nothing here. Undefined when it is.
export function whyNotDispatcher(input: FreshInput, session: string, before: number): string | undefined {
  const evs = input.openers?.[session];
  if (!evs) return `its session ${session} has no openers in the facts: list_events it from its first turn`;
  // An undated event sorts as a tie and can stop the sort reordering anything.
  if (evs.some((e) => Number.isNaN(new Date(e.created_at ?? NaN).getTime()))) return `its session ${session} has an opener with no time`;
  const sorted = [...evs].sort((a, b) => new Date(a.created_at!).getTime() - new Date(b.created_at!).getTime());
  const first = sorted.find((e) => !whyNotTyped(e, session));
  if (!first) return `its session ${session} has no typed turn in the facts`;
  const at = first.created_at ? new Date(first.created_at).getTime() : NaN;
  if (!(at <= before)) return `its session ${session}'s first typed turn is not before the proof`;
  const args = dispatchArgs(first.user?.internal_anthropic_catchall?.message?.content);
  const alias = aliasOf(input.project.name, parsePage(input.project.description));
  const said = args === undefined ? undefined : slugOf(args);
  if (said === undefined || (said !== slugOf(input.project.name) && said !== slugOf(alias))) return `its session ${session} did not open with /dispatch ${alias}`;
  // A slug is not unique: `Nyx: Web` and `Nyx Web` share one, and so do two `Nyx: …` pages
  // with no `Alias:` line, or one page's alias and another's name. So the opener counts only
  // when no other project, in any state (a paused one's dispatcher typed its autos too),
  // answers to it.
  if (!input.projects) return `its session ${session} opened with /dispatch ${args}, and no project list is in the facts to rule out a twin: read every project, any state`;
  const twin = input.projects.find((o) => o.name !== input.project.name && [o.name, aliasOf(o.name, parsePage(o.description))].some((n) => slugOf(n) === said));
  if (twin) return `its session ${session} opened with /dispatch ${args}, which ${twin.name} answers to too: rename one`;
  return undefined;
}

// Why this row's confirmation is not the PM's typed word; undefined when it is.
export function whyUnproven(input: FreshInput, row: RowId): string | undefined {
  const proof: AutoProof | undefined = parseAutoProof(input.autoProof).find((p) => p.row === row);
  if (!proof) return 'no Auto proof: the PM types auto <row> once';
  const ev = (input.events ?? []).find((e) => e.user?.uuid === proof.event);
  if (!ev) return `its proof event ${proof.event} is not in the facts: get_event it`;
  const untyped = whyNotTyped(ev, proof.session);
  if (untyped) return `its proof event ${proof.event} ${untyped}${untyped.startsWith('was not typed') ? ': the PM types auto <row> once' : ''}`;
  const at = ev.created_at ? new Date(ev.created_at).getTime() : NaN;
  if (!(at <= new Date(input.now).getTime())) return `its proof event ${proof.event} has no time before now`;
  if (!goConfirms(ev.user?.internal_anthropic_catchall?.message?.content, row)) return `its proof event ${proof.event} is not an auto that confirms PR-${row}`;
  return whyNotDispatcher(input, proof.session, at);
}

export type FreshEvent = { kind: 'merge'; pr: number } | { kind: 'reconcile' };

export type FreshResult = {
  alias: string;
  event: FreshEvent;
  launch: RowId[]; // rank order
  deferred: RowId[]; // would launch, but the run fired outside the PM's daytime
  skipped: { row: RowId; why: string }[]; // proposed now, not launched unattended
  refused?: string; // the event itself is not one to act on
  stranded: ClaimFact[]; // a pre-claim with no session after STRANDED_MIN: a run died between claim and launch
};

export const STRANDED_MIN = 30;

// The flags an `auto` row may carry and still launch UNATTENDED. Narrower than step 6's: a
// row that needs a sub-issue makes two racing runs create two, so the PM's dispatcher
// creates it.
const AUTO_FLAGS = /^merge gate: /;
const CLOSED = /^(done|canceled|cancelled|duplicate)$/i;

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
export function whyNotAuto(plan: Plan, input: FreshInput, row: RowId): string | undefined {
  const firstDispatch = !!input.project.firstDispatch;
  const v = plan.verdicts.find((x) => x.row === row);
  if (!v) return 'not on the page';
  const pageRow = plan.page.rows.find((r) => r.id === row);
  if (firstDispatch) return "the project's first dispatch: a session the PM opened launches it";
  if (!v.onPath) return 'off the Done means path';
  if (!pageRow || !pageRow.auto) return 'not marked auto: the PM picks it';
  if (!plan.autoRows.includes(row)) return 'auto marker unconfirmed (not on the Auto: line): the PM types auto <row> once';
  const unproven = whyUnproven(input, row);
  if (unproven) return `auto confirmation unproven (${unproven})`;
  if (!pageRow.issues.length) return 'the row names no issue';
  // The queue cap (D4) holds nothing when unread, so unattended a missing read never launches.
  if (!input.pmQueue) return "the PM queue is not in the facts: read it, or the PM's dispatcher launches it";
  for (const id of pageRow.issues) {
    const issue = input.issues[id];
    if (!issue) return `its issue ${id} is not in the facts: read it, or the PM's dispatcher launches it`;
    if (CLOSED.test(issue.state)) return `its issue ${id} is ${issue.state}`;
    if (issue.labels?.includes(WAITING_ON_PM)) return `its issue ${id} is Waiting on PM`;
  }
  const before = input.launches.find((l) => l.project === plan.alias && normRow(l.row) === row);
  if (before) return `launched before (${before.at}, ${before.session ?? 'no session'}): a relaunch is the PM's dispatcher's`;
  // A run that launched and died before posting its update leaves a claim with a session
  // and no launch line: still launched, at any age.
  const held = input.claims.find((c) => pageRow.issues.includes(c.issue) && c.session && !c.released);
  if (held) return `claimed by session ${held.session} (${held.at}): a relaunch is the PM's dispatcher's`;
  if (!autoEligible(v.gate)) return `not auto-eligible (${[...v.gate.planGated, ...v.gate.keptReasons, ...v.gate.privileged.map((s) => `privileged: "${s}"`)].join(', ') || v.gate.mode.toLowerCase()})`;
  const bad = v.flags.filter((f) => !AUTO_FLAGS.test(f));
  if (bad.length) return `flagged: ${bad.join(' · ')}`;
  return undefined;
}

export function freshDispatch(input: FreshInput, event: FreshEvent, plan: Plan = planDispatch(input)): FreshResult {
  const nowMs = new Date(input.now).getTime();
  const stranded = input.claims.filter((c) => !c.released && !c.session && nowMs - new Date(c.at).getTime() > STRANDED_MIN * 60_000 && nowMs - new Date(c.at).getTime() < 24 * 3600_000);
  const base = { alias: plan.alias, event, launch: [] as RowId[], deferred: [] as RowId[], skipped: [] as { row: RowId; why: string }[], stranded };
  if (event.kind === 'merge') {
    const pr = input.prs.find((p) => p.number === event.pr);
    if (!pr || pr.state !== 'merged') return { ...base, refused: `#${event.pr} is not merged in the facts: nothing to act on` };
  }
  const night = !isDaytime(input.now);
  for (const row of plan.proposal) {
    const why = whyNotAuto(plan, input, row);
    if (why) base.skipped.push({ row, why });
    else if (night) base.deferred.push(row);
    else base.launch.push(row);
  }
  return base;
}

// The lock that makes it one launch per merge event. After posting its pre-claim, a run
// re-reads EVERY claim comment on the issue: it launches only if its own comment (by id: two
// runs in one minute mint the same branch) is the earliest live one (unreleased, under a day
// old), ties broken by comment id so both runs agree. A claim with no id never wins.
export function claimWinner(claims: ClaimFact[], issue: string, ownId: string, now: string): boolean {
  const live = claims
    .filter((c) => c.issue === issue && !c.released && new Date(now).getTime() - new Date(c.at).getTime() < 24 * 3600 * 1000)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime() || (a.id ?? '').localeCompare(b.id ?? ''));
  return live.length > 0 && !!live[0].id && live[0].id === ownId;
}

// The claim command's input, built here rather than by hand: every comment on the issue, raw
// (`list_comments`), read for `**Claimed**` and `**Released**`. A Released comment names no
// branch, so it releases every claim before it, as the plan reads the newest one.
export type RawComment = { id: string; body: string; createdAt: string };
export function claimsFromComments(issue: string, comments: RawComment[]): ClaimFact[] {
  const out: ClaimFact[] = [];
  for (const c of [...comments].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) {
    const body = c.body.trim();
    if (/^\*\*Released\*\*/.test(body)) for (const x of out) x.released = true;
    const m = /^\*\*Claimed\*\*[^`]*`([^`]+)`/.exec(body);
    if (m) out.push({ issue, id: c.id, branch: m[1], at: c.createdAt, session: /\b(session_\w+)/.exec(body)?.[1] });
  }
  return out;
}

export function renderFresh(r: FreshResult): string {
  const rows = (xs: RowId[]) => (xs.length ? xs.map((x) => `PR-${x}`).join(', ') : 'none');
  const fired = r.event.kind === 'merge' ? `merge #${r.event.pr}` : 'reconcile';
  const out = [`/dispatch fresh · ${r.alias} · fired by ${fired}`];
  for (const c of r.stranded) out.push(`Stranded claim: ${c.issue} (${c.branch}, ${c.at}) has no session after ${STRANDED_MIN} minutes: a run died between claim and launch; the PM's dispatcher releases it`);
  if (r.refused) {
    out.push(`Refused: ${r.refused}`);
    return out.join('\n');
  }
  out.push(`Launch (auto, unattended): ${rows(r.launch)}`);
  out.push(`Deferred to the 07:31 reconcile (fired outside 07:00 to 22:00 America/Chicago): ${rows(r.deferred)}`);
  out.push(`Skipped (the PM's interactive dispatcher launches these): ${r.skipped.length ? '' : 'none'}`);
  for (const s of r.skipped) out.push(` PR-${s.row} — ${s.why}`);
  out.push(`Fired by: ${fired}`);
  return out.join('\n');
}
