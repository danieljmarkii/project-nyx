// One go per project (CUL-3367 R6; PM, 2026-12-24: "One go per project. Love it. Let's pull
// the trigger."). The PM types `go project` once, on a list dispatch printed, and every row
// on that list starts when what it waits on has merged. No second word.
//
// WHAT IT REPLACES. `auto` was a mark on each row, proven by a typed `auto <rows>` in a
// session that had opened with `/dispatch <name>`, launched only by a scheduled session, and
// never on a project's first run. Of eight real dispatchers none ever got one: it needed a
// second word nobody offered, at least three of five sessions had opened with a plain
// sentence, and a phone's message could not prove it (it carries no session id).
//
// THE PROOF is two messages, read back from the platform every time (record.ts):
//   the offer   what this session printed: the project's own link and one line per row;
//   the go      the PM's typed reply to it.
// The platform stamps who typed a turn and no session can write that stamp, so nothing a
// session says, posts or edits can stand in for the go. The status update carries only a
// POINTER to the two (`Go: session_… · offer <id> · go <id> · <when>`), so a new dispatcher
// reads the same two messages and needs nothing else.
//
// WHAT IT COVERS is what the PM saw: the rows on the offer whose title still begins with
// the words offered. A row added later is not on the list. The plan's own rules (plan.ts) still
// decide when a row is ready, and a row that needs the PM (a database change, a server secret,
// sharing, a brief to react to) starts and then stops.
//
// EVERYTHING ELSE THE PM TYPES IS DATED, and the newest word about a row wins (goState):
//   a row taken out stays out until a newer `go <row>`; no newer `go project` puts it back;
//   a pause stands until a newer `go project`, or for one row until a newer `go <row>`;
//   a picked row starts once, and a launch of it uses the pick up.
//
// Pure: the clock, the record and the facts are arguments.
//
// STATED BLIND SPOTS (C-38):
//   - The go covers a row's title, not its build note. A note edited after the go launches
//     as edited; the gate (a database change, a secret, sharing) is read fresh at launch.
//   - A plain `go` counts when the offer was the last thing said. The session that heard it
//     checks that from its own record; a later dispatcher sees only the two messages, so
//     there it counts when typed within a day of the offer.
//   - The pointer names an offer. A session that wrote an older offer's id by hand would
//     cover that older list; every title is still checked against the page. One that wrote
//     this project's offer beside a go typed for another project in the same session would
//     pass too: finding a go here takes the nearest offer above it, and `check-update` refuses
//     any `Go:` line but the one this run read or found.
//   - Words typed to a dispatcher that died before it posted them are asked for, never seen
//     (`lost`): the answer in `heard` is the dispatcher's.

import type { Launch, Plan, PrFact, RowState, SessionBucket } from './plan.ts';
import { projectKey, readOffer, stillReads, type OfferRow, type ProjectRef } from './offer.ts';
import { normRow, type RowId } from './page.ts';
import { findPrompts, promptLine, unread } from './permission.ts';
import { eventKey, textOf, utc, type Meter, type RawEvent, type SessionRecord, type Turn } from './record.ts';
import type { Wake } from './stall.ts';
import { carriedIn, closingLine, runPosts, whoRuns, type Owner, type Post } from './status.ts';
import { hear, readTyped, rowsNamed, type Dated, type Events, type Heard, type Known, type PageRows } from './typed.ts';
import { readHeard } from './words.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const earlier = (a: string, b?: string) => (b && ms(b) < ms(a) ? b : a);
const later = (a: string | undefined, b: string | undefined) => (a && !(ms(b) > ms(a)) ? a : b);

export type Pointer = { session: string; offer: string; go: string; at?: string };
export type Go = Pointer & { at: string; rows: OfferRow[] };

// ---- proving it, from the platform's copies --------------------------------------------------

// The clients a person types in, each measured on a real message: the web app (2026-11-29)
// and the phone (2026-12-24). A client not on the list is refused, loud.
export const TYPED_CLIENTS = ['web_claude_ai', 'ios'];

export function whyNotTyped(ev: RawEvent, session: string): string | undefined {
  const c = ev.user?.internal_anthropic_catchall;
  if (!c || c.message?.role !== 'user') return 'is not a message to that session';
  if (c.inbound_origin !== undefined || c.text_not_typed === true || c.isSynthetic === true) return `was not typed (${c.inbound_origin ?? (c.text_not_typed ? 'text_not_typed' : 'isSynthetic')})`;
  if (c.parent_tool_use_id) return 'was sent to a helper, not to the session';
  if (!TYPED_CLIENTS.includes(c.client_platform ?? '')) return `came from ${c.client_platform ?? 'no client'}, not one a person types in`;
  // The phone's messages name no session. The read did, and a wrong one answers nothing.
  if (c.session_id !== undefined && c.session_id !== session) return `is in ${c.session_id}, not ${session}`;
  return undefined;
}

export type Reader = (session: string, uuid: string) => RawEvent | 'missing' | undefined;
export type Proof = { go: Go } | { unread: string[] } | { why: string; early?: boolean }; // early: typed before that offer

export function proveGo(p: Pointer, read: Reader, project: ProjectRef, now: string, known: Known, means?: string): Proof {
  const offered = read(p.session, p.offer);
  const typed = read(p.session, p.go);
  const unreadIds = [...(offered ? [] : [p.offer]), ...(typed ? [] : [p.go])];
  if (unreadIds.length) return { unread: unreadIds };
  if (offered === 'missing') return { why: `its offer ${p.offer} is not in ${p.session}` };
  if (typed === 'missing') return { why: `its go ${p.go} is not in ${p.session}` };
  const said = offered!.assistant?.internal_anthropic_catchall;
  if (!said || said.message?.role !== 'assistant' || said.parent_tool_use_id) return { why: `its offer ${p.offer} is not something that session said` };
  const offer = readOffer(textOf(said.message.content));
  if (!offer) return { why: `its offer ${p.offer} holds no list of rows` };
  if (!projectKey(project.url)) return { why: 'the facts carry no project.url, so it cannot be tied to this project' };
  if (offer.project !== projectKey(project.url)) return { why: `its offer ${p.offer} is for another project` };
  const untyped = whyNotTyped(typed as RawEvent, p.session);
  if (untyped) return { why: `its go ${p.go} ${untyped}` };
  const [at, from] = [ms((typed as RawEvent).created_at), ms((offered as RawEvent).created_at)];
  if (!(from <= at) || !(at <= ms(now))) return { why: `its go ${p.go} was not typed between the offer and now`, early: at < from };
  const text = textOf((typed as RawEvent).user!.internal_anthropic_catchall!.message!.content);
  const reply = readTyped(text, means, { alias: project.alias, name: project.name, rows: offer.rows.length, asks: offer.asks }, known);
  const says = 'said' in reply ? reply.said.go : undefined;
  if (!says) return { why: `its go ${p.go} does not read as one${'why' in reply ? `: ${reply.why}. If it is, say it in \`heard\`: {"${p.go}": "go project"}, with what it leaves out` : ''}` };
  if (says === 'plain' && (!offer.last || at - from > DAY)) return { why: `its go ${p.go} is a plain "go", and the offer was not the last thing said or is over a day old` };
  return { go: { ...p, at: earlier((typed as RawEvent).created_at!, p.at), rows: offer.rows } };
}

// After the first public build the PM is asked again (ruled 2026-12-24). Their yes is
// written here, in a gate file, so it lands on the PM's own merge.
export const ONE_GO_AFTER_PUBLIC: { on: string; issue: string } | null = null;

// A phone's message may be kept here under another id than the platform's (nothing measured
// says it is, or is not). When the platform has none by ours, its copy is the typed message
// with the same words in the same two minutes.
const NEAR = 2 * 60_000;
const sentAt = (t: Turn) => ms(t.stamp ?? t.at); // not where it stands, behind an answer it landed in
function platformId(rec: SessionRecord, self: string, t: Turn): string | undefined {
  for (const [key, ev] of rec.events) {
    const said = ev.user;
    if (!said?.uuid || key !== eventKey(self, said.uuid) || whyNotTyped(ev, self)) continue;
    if (textOf(said.internal_anthropic_catchall!.message!.content).trim() === t.text.trim() && Math.abs(ms(ev.created_at) - sentAt(t)) < NEAR) return said.uuid;
  }
  return undefined;
}

// ---- where the project stands: the go, and every dated word since ------------------------------

// live     proven, and it covers `go.rows`
// unread   found, and the reads that prove it have not been made here
// blind    this session's own record was not read, so no read can find one
// ended    the first public build shipped
export type GoState = {
  kind: 'live' | 'none' | 'unread' | 'blind' | 'ended';
  go?: Go;
  pointer?: Pointer; // the newest one known, proven or not: carried on, never dropped
  why?: string; // what was not taken as the go, and why
  reads: string[]; // the calls that prove it
  owner: Owner; // which session runs the project
  pausedAt?: string; // the newest pause, wherever it was typed
  outs: Map<string, string>; // what stands taken out: a row, or an issue no row carries
  picks: Map<string, string>; // what stands picked, and has not started since
  since?: string; // the go's time, or the oldest standing pick's: what the pauses count from
  holds: string[]; // typed or lost, and not understood: nothing starts over these
  open: string[]; // every one of them, which the offer and the next update wait for
  took: string[];
  notes: string[];
  readTo?: { session: string; id?: string; at?: string }; // this session, and the last message typed here
};

export type StateInput = {
  project: ProjectRef;
  rows: (PageRows[number] & { offPath?: boolean })[]; // the page's
  now: string; // the machine's clock: a go typed after the facts were read is still a go
  known: Known;
  self?: string;
  record?: SessionRecord;
  posts: Post[]; // the run and pause updates, newest first
  sessions: Record<string, SessionBucket>;
  launchedAt: (name: string) => string | undefined; // the newest launch of a row, or of an issue
  heard?: Heard;
  picked?: { name: string; at: string }[]; // rows the PM typed, given only when the record cannot be read
  publicBuild: boolean;
  renewed?: { on: string; issue: string } | null;
};

export function goState(i: StateInput): GoState {
  const { record: rec, self, project } = i;
  const carried = carriedIn(i.posts);
  const heard = i.heard ?? {};
  const read: Reader = (s, u) => rec?.events.get(eventKey(s, u)) ?? (rec?.missing.has(eventKey(s, u)) ? 'missing' : undefined);
  const platform = (id: string) => (self ? rec?.events.get(eventKey(self, id))?.created_at : undefined);
  const prove = (p: Pointer) => proveGo(p, read, project, i.now, i.known, heard[p.go]);
  // A message keeps the time an update took it in with. Dated by the new machine that hands it
  // over again, an old pause would stop what a newer go elsewhere had started.
  const settled = new Map(runPosts(i.posts).flatMap((p) => {
    const [, id, at] = closingLine(p.body, 'Read to')?.split(' · ') ?? [];
    return id && at ? [[id, at] as const] : [];
  }));

  // The newest go typed here, under the list it answers. A message that lands while a session is
  // still writing sits after that answer in the record, and answers the list above it.
  const late = new Set<string>();
  let ev: Events;
  let found: Pointer | undefined;
  let list: string | undefined;
  for (;;) {
    ev = hear({ turns: rec?.turns ?? [], project, rows: i.rows, known: i.known, heard, late, readTo: self ? carried.readTo.get(self) : undefined, platform: (id) => platform(id) ?? settled.get(id) });
    const g = ev.gos.at(-1);
    found = g && self ? { session: self, offer: g.offer, go: g.go, at: g.at } : undefined;
    if (!found || !rec) break;
    if (rec.missing.has(eventKey(self!, found.go))) {
      const turn = rec.turns.find((t) => t.uuid === found!.go)!;
      const id = platformId(rec, self!, turn);
      const l = rec.listed.get(self!);
      const since = l && ms(l.at) > sentAt(turn);
      // Absent from a list only when the list was read, and reaches back past it. A page too
      // large to keep is asked for again smaller, and one of two that still is ends the search.
      const limit = !since || l.unread === undefined ? 40 : l.unread > 10 ? 10 : l.unread > 2 ? 2 : 0;
      if (id) found = { ...found, go: id };
      else if (limit && (!since || l.unread !== undefined || (l.next && !(ms(l.from) < sentAt(turn) - NEAR))))
        list = `list_events · session_id ${self} · kinds ["user"] · limit ${limit}${since && l.next ? ` · before_id ${l.next}` : ''} (the platform keeps the message under another id)`;
    }
    const proof = list ? undefined : prove(found);
    if (!proof || !('early' in proof && proof.early)) break;
    late.add(found.offer);
  }

  // Words nobody can see here: typed in this session before its record begins, or in the one it
  // took the project from, after the last update that had read that session. They are asked for.
  // What `heard` says of them can start nothing: the time of a word nobody can see is a guess, and
  // the PM can type it again. For the same reason a stop from another session counts as newer than
  // all that was typed here: it may have been, and this session's next update settles its time.
  const owner = whoRuns({ posts: i.posts, self, sessions: i.sessions, takeOver: ev.takeOver?.at, now: i.now });
  const outs = new Map(ev.outs);
  const picks = new Map<string, Dated>(ev.picks);
  let pausedAt = ev.pause;
  const takeOut = (name: string, at: string) => (rowsNamed(i.rows, name) ?? []).forEach((r) => outs.set(r, later(outs.get(r), at)!));
  const pick = (name: string, p: Dated) => (rowsNamed(i.rows, name) ?? []).forEach((r) => void (ms(picks.get(r)?.at) > ms(p.at) || picks.set(r, p)));
  const upTo = (s: string) => carried.readTo.get(s)?.posted;
  const lost = [
    ...(rec && self && !rec.whole && !(ms(rec.from) <= ms(upTo(self))) ? [{ session: self, what: `typed here before this record begins (${rec.from ?? 'at a time it does not say'})` }] : []),
    ...(owner.mine && owner.from ? [{ session: owner.from, what: `typed in ${owner.from}, which ran this before (list_events on it, kinds ["user"], or ask)` }] : []),
  ];
  const told: string[] = [];
  // Its own lost words came just before the next one it holds: the first in the record, or the last
  // message handed over again, by the time an update or the platform gives it.
  const typedHere = [ms(rec?.from), ...(rec?.turns ?? []).filter((t) => t.who === 'person').map((t) => Math.min(sentAt(t), ms(settled.get(t.uuid) ?? platform(t.uuid)) || Infinity))];
  const gaps = lost.flatMap(({ session, what }) => {
    const after = upTo(session);
    // The PM may have typed on while that update was written, so they come after the word it had
    // read, or after nothing when it had read none.
    const since = carried.readTo.get(session)?.at;
    const first = after ? ms(after) + 1000 : (ms(rec?.from) || 0) - 1;
    const next = session === self ? typedHere.filter((x) => x > (ms(since) || 0)) : [];
    const at = utc(new Date(next.length ? Math.min(...next) - 1000 : Math.max(first, ms(ev.newest?.at) || 0)).toISOString())!; // as an update writes it, or one more is due
    const line = `what the PM ${what}${since ? `, after ${since}` : ''}`;
    const means = heard[session];
    const r = means === undefined ? undefined : readHeard(means, project);
    if (!r || 'why' in r || r.said.go || r.said.start.length || r.said.takeOver || r.said.out.some((n) => !rowsNamed(i.rows, n)))
      return [`${line}${r ? ` ("${means}" cannot stand for it)` : ''}. Say what of it still stands in \`heard\`: {"${session}": "nothing"}, "pause" or "skip 07"; a go in it is typed again`];
    r.said.out.forEach((n) => takeOut(n, at));
    if (r.said.pause) pausedAt = later(pausedAt, at);
    told.push(`${line} as "${means}"`);
    return [];
  });
  const unsettled = [...gaps, ...ev.unread.filter((u) => !u.again).map((u) => `${u.line}. Say what it means in \`heard\`: {"${u.id}": "pause"}, "skip 07", "go 07 13" or "nothing"`)];

  // An id written wrong settles nothing, and what it was for is still asked: say which one it is.
  const asked = [...(rec?.turns ?? []).map((t) => t.uuid), ...lost.map((l) => l.session), ...carried.go.map((p) => p.go), ...(found ? [found.go] : [])];
  const strays = unsettled.length ? Object.keys(heard).filter((k) => !asked.includes(k)) : [];

  for (const at of carried.pauses) pausedAt = later(pausedAt, at);
  for (const o of carried.out) takeOut(o.name, o.at);
  for (const q of carried.queued) pick(q.name, { id: '', at: q.at });
  if (!rec) for (const n of i.picked ?? []) pick(n.name, { id: '', at: n.at });

  // A launch after it was typed uses a pick up (its line may be kept to the minute), and answers
  // an older word that took the row out.
  const left = new Map([...outs].filter(([k, at]) => !(ms(picks.get(k)?.at) > ms(at)) && !(ms(i.launchedAt(k)) > ms(at))));
  const standing = [...picks].filter(([k, p]) => !(ms(i.launchedAt(k)) + 60_000 > ms(p.at)) && !left.has(k));
  // A row off the Done means path is never queued (D1 rule 4): a pick of one is for now.
  const over = (k: string, p: Dated) => !!i.rows.find((r) => r.id === k)?.offPath && !isFresh(p.at, i.now);
  const waiting = standing.filter(([k, p]) => !over(k, p));
  // A new machine dates the message it is handed again by its own clock, so in a record that
  // starts in the middle the platform says when a start was typed. A stop needs no such read.
  const dated = rec && self && !rec.whole ? [...waiting.map(([k, p]) => ({ what: `"go ${k}"`, id: p.id })), ...(ev.takeOver ? [{ what: '"take over"', id: ev.takeOver.id }] : [])] : [];
  const undated = dated.filter((x) => x.id && !platform(x.id)).map((x) => `when ${x.what} was typed: ${read(self!, x.id) === 'missing' ? `the platform has no message ${x.id}. Say "nothing" for it in \`heard\`, and ask for those words again` : `get_event · session_id ${self} · event_uuid ${x.id}`}`);

  const readTo = ev.newest ?? (self ? carried.readTo.get(self) : undefined);
  const state: Omit<GoState, 'kind'> = {
    reads: [],
    owner,
    ...(pausedAt ? { pausedAt } : {}),
    outs: left,
    picks: new Map(waiting.map(([k, p]) => [k, p.at])),
    holds: [],
    open: [...undated, ...unsettled],
    took: [...ev.took, ...told],
    notes: [
      ...carried.notes,
      ...strays.map((k) => `\`heard\` has an entry for ${k}, which is no message or session here. Check the id`),
      // The page was renumbered, or the row left it. Said, since a pick nobody can place is the PM's word lost.
      ...new Set([...carried.queued, ...carried.out].filter((x) => !rowsNamed(i.rows, x.name)).map((x) => `an update names PR-${x.name}, which is no row of the page now. Ask the PM which row they meant`)),
      ...standing.filter(([k, p]) => over(k, p)).map(([k, p]) => `PR-${k} is off the Done means path, so your "go ${k}" (${p.at}) ran out after two hours without a start. Only a new one starts it`),
    ],
    ...(self ? { readTo: { session: self, ...(readTo?.id && readTo.at ? { id: readTo.id, at: readTo.at } : {}) } } : {}),
  };
  // What nobody has understood holds a start whenever it was typed: "not the clipboard one" stands
  // before the list and the "go" that answers it, and the row would have started by the update.
  const from = (start?: string) => ({ ...state, since: start, holds: start ? state.open : [] });
  const oldest = waiting.map(([, p]) => p.at).sort((a, b) => ms(a) - ms(b))[0];
  if (i.publicBuild && !(i.renewed ?? ONE_GO_AFTER_PUBLIC)) return { kind: 'ended', ...from(oldest) };

  const pointers = [found, ...carried.go].filter((p, n, all): p is Pointer => !!p && all.findIndex((q) => q?.go === p.go) === n);
  const pointerOf = (p: Pointer): Pointer => ({ session: p.session, offer: p.offer, go: p.go, ...(p.at ? { at: p.at } : {}) });
  const pointer = pointers[0] && { pointer: pointerOf(pointers[0]) };
  if (!rec || !self) return { kind: 'blind', ...from(oldest), ...pointer };
  const proofs = pointers.map((p) => ({ p, proof: p === found && list ? { unread: [] } : prove(p) }));
  // Different pointers (a newer go typed here, older ones carried) are all read before any
  // counts: which is newest is the platform's to say.
  const reads = [...(list ? [list] : []), ...proofs.flatMap(({ p, proof }) => ('unread' in proof ? proof.unread.map((id) => `get_event · session_id ${p.session} · event_uuid ${id}`) : []))];
  if (reads.length) return { kind: 'unread', ...from(oldest), reads, ...pointer };
  const go = proofs.flatMap(({ proof }) => ('go' in proof ? [proof.go] : [])).sort((a, b) => ms(b.at) - ms(a.at))[0];
  const refused = [...proofs.flatMap(({ p, proof }) => ('why' in proof ? [{ at: p.at, why: proof.why }] : [])), ...ev.unread.filter((u) => u.again).map((u) => ({ at: u.at, why: `${u.line}: print the offer and ask for it again` }))];
  if (!go) return { kind: 'none', ...from(oldest), ...(refused.length ? { why: refused.map((r) => r.why).join('; ') } : {}) };
  return {
    kind: 'live',
    ...from(go.at),
    go: { session: go.session, offer: go.offer, go: go.go, at: go.at, rows: go.rows },
    pointer: pointerOf(go),
    // One typed before the go that stands was asked for again, and this is the answer.
    notes: [...state.notes, ...refused.filter((r) => !(ms(r.at) < ms(go.at))).map((r) => `not taken as a newer go, and the older one stands: ${r.why}`)],
  };
}

export const isPaused = (s: Pick<GoState, 'pausedAt' | 'go'>) => !!s.pausedAt && !(ms(s.go?.at) > ms(s.pausedAt));
// A row the PM named since is past the pause.
export const isHeldByPause = (s: Pick<GoState, 'pausedAt' | 'go'>, named?: string) => isPaused(s) && !(ms(named) > ms(s.pausedAt));

// ---- what it covers, and what holds a covered row ---------------------------------------------

// Undefined when the go covers the row; else why not.
export function whyNotCovered(go: Go, row: { id: RowId; what: string }): { why: string; by: 'you' } | undefined {
  const o = go.rows.find((r) => r.row === row.id);
  if (!o) return { why: 'it was not on the list your go answered', by: 'you' };
  if (!stillReads(o.what, row.what)) return { why: `its title changed since your go (it read "${o.what}")`, by: 'you' };
  return undefined;
}

export type EndFacts = { sessions: Record<string, SessionBucket>; prs: PrFact[]; wakes?: Wake[] };
export type LaunchFacts = EndFacts & { launches: Launch[] };
export type End = 'going' | 'landed' | 'died' | 'spoke' | 'silent' | 'gone' | 'unread';

// How one launch ended, by what GitHub and the session list say. A row whose PR the plan
// matched under another branch name has landed or is going, whatever its launch line says.
export function endOf(l: Launch, f: EndFacts, row?: RowState): End {
  if (row?.kind === 'merged') return 'landed';
  if (row?.kind === 'open' || row?.kind === 'parked') return 'going';
  const pr = f.prs.find((p) => p.headRef === l.branch);
  if (pr) return pr.state === 'merged' ? 'landed' : pr.state === 'open' ? 'going' : 'gone';
  const bucket = l.session ? f.sessions[l.session] : 'gone';
  if (!bucket) return 'unread'; // plan.ts asks for it, and starts nothing before it is read
  if (bucket === 'working' || bucket === 'blocked' || bucket === 'review_ready') return 'going';
  if ((f.wakes ?? []).some((w) => w.session === l.session)) return 'spoke';
  return bucket === 'failed' ? 'died' : bucket === 'completed' ? 'silent' : 'gone';
}

// The launches of one project that have not merged. A session whose row landed has nothing
// left that a new row waits for, so nobody is sent to read whether it sits on a prompt.
export function notLanded(alias: string, f: LaunchFacts, plan: Pick<Plan, 'verdicts'>): Launch[] {
  return f.launches.filter((l) => l.project === alias && endOf(l, f, plan.verdicts.find((v) => v.row === normRow(l.row))?.state) !== 'landed');
}

export const STARTS_UNDER_ONE_GO = 2; // the start, and one more when its session crashed

// A covered, ready row that was started before (`own`: its launches, newest first). A session
// that crashed is started again once, since the go already covers the row; every other end is
// the PM's to read. A session that had ended before the go holds nothing: the row stood on the
// list they said go to. (One that waits for an answer is not ready: plan.ts holds its row.)
export function whyNotAgain(go: Go, own: Launch[], f: EndFacts): { why: string; by: 'you' | 'dispatch' } | undefined {
  if (!own.length) return undefined;
  const end = endOf(own[0], f);
  const name = own[0].session ?? 'its session';
  const you = (why: string) => ({ why, by: 'you' as const });
  if (end === 'landed') return you('started before, and its PR has merged');
  if (end === 'going') return you(`started before (${own[0].at}) and still going in ${name}`);
  if (!(ms(own[0].at) > ms(go.at))) return undefined;
  if (end === 'unread') return { why: `started before, and what ${name} is doing was not read`, by: 'dispatch' };
  if (end === 'gone') return you(`started before, and ${name} was closed`);
  if (!f.wakes) return { why: `started before, and whether ${name} reported anything was not read (the \`wakes\` fact)`, by: 'dispatch' };
  if (end === 'spoke') return you(`started before, and ${name} reported and opened no PR`);
  if (end === 'silent') return you(`started before, and ${name} ended with no PR and no word`);
  if (own.filter((l) => ms(l.at) > ms(go.at)).length >= STARTS_UNDER_ONE_GO) return you(`started ${STARTS_UNDER_ONE_GO} times under this go, and neither session finished`);
  return undefined;
}

// ---- the pauses -----------------------------------------------------------------------------

// `path` is the workflow's file; a run without one counts as the CI run the go waits on.
export type MainRun = { status?: string; conclusion?: string | null; head_sha?: string; created_at?: string; html_url?: string; path?: string };

export type PauseInput = LaunchFacts & {
  now: string;
  state: Pick<GoState, 'go' | 'since' | 'pausedAt' | 'holds'>;
  plan: Pick<Plan, 'alias' | 'alarms' | 'verdicts' | 'unread'>;
  mainRuns?: MainRun[]; // main's workflow runs, raw from GitHub, newest page
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  meters?: Meter[];
  metersAt?: string;
  noGo?: boolean; // none can count here: no record, no link to the project, or the public build shipped
};

// `paused` is the PM's own word, and a newer `go <row>` lifts it for that row. `stop` starts
// nothing by itself and tells the PM once. `read` starts nothing until the dispatcher has read
// it. `note` is said and holds nothing.
export type Pauses = { paused?: string; stop: string[]; read: string[]; note: string[] };

const WEEK = 7 * DAY;
export const METER_FLOOR = 0.5; // below half used, a fast first day says nothing yet
const METER_STALE = 12 * HOUR;

export function meterVerdict(m: Meter, now: string): string | undefined {
  const left = m.resetsAt * 1000 - ms(now);
  if (left <= 0 || left > WEEK) return undefined;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  if (m.status && !m.status.startsWith('allowed')) return `the weekly usage meter is at its limit (${pct(m.used)} used)`;
  const pace = m.used / (1 - left / WEEK);
  return m.used >= METER_FLOOR && pace > 1 ? `the weekly usage meter runs out before it resets (${pct(m.used)} used, on pace for ${pct(pace)})` : undefined;
}

export function pausesOf(f: PauseInput): Pauses {
  const out: Pauses = { stop: [], read: [], note: [] };
  const { alias } = f.plan;
  out.read.push(...new Set([...f.plan.unread, ...f.state.holds]));
  // No `<row>`: a page takes it for a tag and shows nothing there.
  const again = f.noGo ? '"go" and its number starts one row' : '"go project" starts it again, and "go" and its number one row';
  if (isPaused(f.state)) out.paused = `you paused it (${f.state.pausedAt}); ${again}`;

  const finished = (file: string, orNone = false) =>
    (f.mainRuns ?? []).filter((r) => (r.path ? r.path.endsWith(`/${file}`) : orNone) && r.status === 'completed' && r.conclusion && !/^(cancelled|skipped)$/.test(r.conclusion)).sort((a, b) => ms(b.created_at) - ms(a.created_at))[0];
  const says = (r: MainRun) => `${r.conclusion} at ${(r.head_sha ?? '').slice(0, 9)}${r.html_url ? ` (${r.html_url})` : ''}`;
  const done = finished('ci.yml', true);
  const broken = done && done.conclusion !== 'success' ? `main is broken: its newest finished CI run says ${says(done)}` : undefined;
  // Nothing starts by itself, so nothing here could stop it. The one thing a go would run into at
  // once is said beside the offer.
  if (!f.state.since) {
    if (broken) out.note.push(`${broken}. A go would start nothing before that is fixed: say so with the offer`);
    return out;
  }
  if (!done) out.read.push("main's newest finished CI run (the `mainRuns` fact)");
  if (broken) out.stop.push(broken);
  // The simulator run holds nothing, so nobody sees it red unless this says so.
  const sim = finished('sim-smoke.yml');
  if (sim && sim.conclusion !== 'success') out.note.push(`the simulator run on main says ${says(sim)}. It holds nothing; read it, and file what it found if nobody has`);

  // Two in a row: the two newest launches since the go (or the oldest pick that waits) that have
  // ended, both with nothing.
  const ends = f.launches
    .filter((l) => l.project === alias && ms(l.at) > ms(f.state.since))
    .sort((a, b) => ms(b.at) - ms(a.at))
    .map((l) => ({ l, end: endOf(l, f, f.plan.verdicts.find((v) => v.row === normRow(l.row))?.state) }))
    .filter((x) => x.end !== 'going' && x.end !== 'unread')
    .slice(0, 2);
  const nothing: End[] = ['died', 'silent', 'gone'];
  const both = ends.length === 2 && ends.every((x) => nothing.includes(x.end));
  if (both && !f.wakes) out.read.push('whether the last two sessions reported before they ended (the `wakes` fact, an empty list if none did)');
  else if (both) out.stop.push(`two sessions in a row ended with nothing: ${ends.map((x) => `PR-${x.l.row} (${x.l.session ?? 'no session'})`).join(', ')}; ${again}`);

  const asked = f.needsAction ?? {};
  const still = notLanded(alias, f, f.plan);
  const missing = unread({ alias, launches: still, sessions: f.sessions, needsAction: asked });
  if (missing.length) out.read.push(`whether these sessions sit on a prompt: ${missing.join(', ')} (get_session, into \`needsAction\`)`);
  for (const p of findPrompts({ alias, launches: still, sessions: f.sessions, needsAction: asked, titles: f.titles, wakes: f.wakes ?? [] }))
    if (p.kind === 'permission') out.stop.push(`a session is frozen: ${promptLine(p)}`);

  for (const a of f.plan.alarms) if (a.kind === 'forecast') out.stop.push(`the project passed its forecast: ${a.fork}`);

  const fresh = f.meters?.length && f.metersAt && ms(f.now) - ms(f.metersAt) < METER_STALE ? f.meters : undefined;
  if (!fresh) out.note.push('the weekly usage meters were not read: list_events on this session, kinds ["rate_limit_event"], limit 100; none in it, the same with before_id set to its first_id');
  for (const m of fresh ?? []) {
    const v = meterVerdict(m, f.now);
    if (v) out.stop.push(v);
  }
  return out;
}

// Which of the rows ready to start do, now. Nothing starts over a fact or a message nobody read.
// A row the PM named in the last two hours is asked for by name, so only their own later pause
// holds it; every other row waits out the stops and the night too.
const FRESH = 2 * HOUR;
export const isFresh = (typed: string | undefined, now: string) => ms(now) - ms(typed) < FRESH;
export type Starts = { now: RowId[]; held: RowId[]; night: RowId[] };
export function startsNow(i: { launch: RowId[]; state: Pick<GoState, 'go' | 'pausedAt' | 'picks'>; pauses: Pauses; now: string }): Starts {
  const out: Starts = { now: [], held: [], night: [] };
  for (const r of i.launch) {
    const at = i.state.picks.get(r);
    const fresh = isFresh(at, i.now);
    if (i.pauses.read.length || isHeldByPause(i.state, at) || (!fresh && i.pauses.stop.length)) out.held.push(r);
    else if (!fresh && !isDaytime(i.now)) out.night.push(r);
    else out.now.push(r);
  }
  return out;
}

// ---- the hours -------------------------------------------------------------------------------

export const DAY_START_HOUR = 7; // America/Chicago, until R3 has held for a week
export const DAY_END_HOUR = 22;
export function isDaytime(iso: string): boolean {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso))) % 24;
  return h >= DAY_START_HOUR && h < DAY_END_HOUR;
}
// Two dispatchers that wake in the same minute count the same free slots, so each project's
// held rows start at a minute of its own: its place among the live ones, by name (up to thirty).
export function morningOf(alias: string, live: string[]): string {
  return `07:${30 + ([...new Set([alias, ...live])].sort().indexOf(alias) % 30)}`;
}
