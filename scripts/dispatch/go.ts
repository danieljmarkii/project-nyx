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
import { addedTo, projectKey, readOffer, stillReads, type OfferRow, type ProjectRef } from './offer.ts';
import { normRow, type RowId } from './page.ts';
import { findPrompts, promptLine, unread } from './permission.ts';
import { eventKey, textOf, utc, type Meter, type RawEvent, type SessionRecord, type Turn } from './record.ts';
import { CI_WAIT_CHECK_IN_MIN, type Wake } from './stall.ts';
import { carriedIn, closingLine, runPosts, titleOf, whoRuns, type Owner, type Post } from './status.ts';
import { hear, readTyped, rowsNamed, type Dated, type Events, type Heard, type Known, type PageRows } from './typed.ts';
import { readHeard } from './words.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const earlier = (a: string, b?: string) => (b && ms(b) < ms(a) ? b : a);
const later = (a: string | undefined, b: string | undefined) => (a && !(ms(b) > ms(a)) ? a : b);

export type Pointer = { session: string; offer: string; go: string; at?: string };
// `listedAt`: when its list was printed, which is what the PM had read. `earlier`: the goes before
// it that also prove, newest first.
export type Go = Pointer & { at: string; rows: OfferRow[]; listedAt: string; earlier?: Go[] };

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
  return { go: { ...p, at: earlier((typed as RawEvent).created_at!, p.at), rows: offer.rows, listedAt: (offered as RawEvent).created_at! } };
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
  pausedBy?: string; // the words of one typed here: what `heard` took for a pause may be none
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
  rows: (PageRows[number] & { offPath?: boolean; what?: string })[]; // the page's
  now: string; // the machine's clock: a go typed after the facts were read is still a go
  known: Known;
  self?: string;
  record?: SessionRecord;
  posts: Post[]; // the run and pause updates, newest first
  sessions: Record<string, SessionBucket>;
  lastLaunch: (name: string) => Pick<Launch, 'at' | 'how'> | undefined; // the newest of a row, or of an issue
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

  // A start the platform has no copy of has no time either, so it is asked for again: `heard` says
  // "nothing" for this one, and only here may it, of a message the script read by itself.
  const dropped = (id: string) => !!rec && !rec.whole && read(self!, id) === 'missing' && /^\s*nothing[\s.]*$/i.test(heard[id] ?? '');

  // The newest go typed here, under the list it answers. A message that lands while a session is
  // still writing sits after that answer in the record, and answers the list above it.
  const late = new Set<string>();
  let ev: Events;
  let found: Pointer | undefined;
  let list: string | undefined;
  for (;;) {
    ev = hear({ turns: rec?.turns ?? [], project, rows: i.rows, known: i.known, heard, late, readTo: self ? carried.readTo.get(self) : undefined, platform: (id) => platform(id) ?? settled.get(id), dropped });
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
  const { takeOver } = ev;
  const owner = whoRuns({ posts: i.posts, self, sessions: i.sessions, takeOver: takeOver?.at });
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
  const unsettled = [...gaps, ...ev.unread.filter((u) => !u.again).map((u) => `${u.line}. Say what it means in \`heard\`: {"${u.id}": "pause"}, "skip 07", "go 07 13" or "nothing"${u.when ? ". It names a condition: put that in the row's issue as its `waits`, or the row starts now" : ''}`)];

  // An id written wrong settles nothing, and what it was for is still asked: say which one it is.
  const asked = [...(rec?.turns ?? []).map((t) => t.uuid), ...lost.map((l) => l.session), ...carried.go.map((p) => p.go), ...(found ? [found.go] : [])];
  const strays = unsettled.length ? Object.keys(heard).filter((k) => !asked.includes(k)) : [];

  // A stop an update carries stands until the PM types what lifts it, also one that `heard` had
  // wrong: a session that could take one back could lift a pause they meant.
  for (const at of carried.pauses) pausedAt = later(pausedAt, at);
  const listed = new Map<string, string>(); // a row → the newest update that has it as left out
  for (const o of carried.out) {
    takeOut(o.name, o.at);
    (rowsNamed(i.rows, o.name) ?? []).forEach((r) => listed.set(r, later(listed.get(r), o.posted)!));
  }
  const pausedBy = pausedAt ? rec?.turns.find((t) => t.who === 'person' && [sentAt(t), ms(settled.get(t.uuid)), ms(platform(t.uuid))].includes(ms(pausedAt))) : undefined;
  // A number the page has since given to other work is not the row the PM picked.
  const isOther = (q: (typeof carried.queued)[number]) => {
    const now = i.rows.find((r) => r.id === q.name)?.what;
    return !!q.what && now !== undefined && !`${titleOf(now)} `.startsWith(`${q.what} `);
  };
  for (const q of carried.queued) if (!isOther(q)) pick(q.name, { id: '', at: q.at });
  if (!rec) for (const n of i.picked ?? []) pick(n.name, { id: '', at: n.at });

  // A launch after it was typed uses a pick up (its line may be kept to the minute). A word that
  // took a row out stands until a newer one starts it. Where no start of the row can be seen, one
  // launched since by its number was asked for since; one the go was making as they typed it was
  // not, one nobody has said the reason for may be that, and one an update still had as left out
  // afterwards came of a word from before the PM took it out. A start such an update had read, and
  // still left the row out, was set aside.
  const answered = (k: string) => {
    const l = i.lastLaunch(k);
    return l && /^(?:picked|queued|adhoc)$/.test(l.how ?? '') && !(ms(listed.get(k)) > ms(l.at)) ? l.at : undefined;
  };
  const begun = (k: string) => (ms(listed.get(k)) > ms(ev.starts.get(k)) ? undefined : ev.starts.get(k));
  const left = new Map([...outs].filter(([k, at]) => !(ms(begun(k) ?? picks.get(k)?.at ?? answered(k)) > ms(at)) && !(ms(picks.get(k)?.at) > ms(at))));
  const standing = [...picks].filter(([k, p]) => !(ms(i.lastLaunch(k)?.at) + 60_000 > ms(p.at)) && !left.has(k));
  // A row off the Done means path is never queued (D1 rule 4): a pick of one is for now.
  const over = (k: string, p: Dated) => !!i.rows.find((r) => r.id === k)?.offPath && !isFresh(p.at, i.now);
  const waiting = standing.filter(([k, p]) => !over(k, p));
  // A new machine dates the message it is handed again by its own clock, so in a record that
  // starts in the middle the platform says when a start was typed. A stop needs no such read.
  const dated = rec && self && !rec.whole ? [...waiting.map(([k, p]) => ({ what: `"go ${k}"`, id: p.id })), ...(takeOver ? [{ what: '"take over"', id: takeOver.id }] : [])] : [];
  const undated = dated.filter((x) => x.id && !platform(x.id)).map((x) => `when ${x.what} was typed: ${read(self!, x.id) === 'missing' ? `the platform has no message ${x.id}. Say "nothing" for it in \`heard\`, and ask for those words again` : `get_event · session_id ${self} · event_uuid ${x.id}`}`);

  const readTo = ev.newest ?? (self ? carried.readTo.get(self) : undefined);
  const state: Omit<GoState, 'kind'> = {
    reads: [],
    owner,
    ...(pausedAt ? { pausedAt } : {}),
    ...(pausedBy ? { pausedBy: pausedBy.text.trim().replace(/\s+/g, ' ').slice(0, 80) } : {}),
    outs: left,
    picks: new Map(waiting.map(([k, p]) => [k, p.at])),
    holds: [],
    open: [...undated, ...(owner.mine && owner.unread ? [owner.unread] : []), ...unsettled],
    took: [...ev.took, ...told],
    notes: [
      ...carried.notes,
      ...strays.map((k) => `\`heard\` has an entry for ${k}, which is no message or session here. Check the id`),
      // The page was renumbered, or the row left it. Said, since a pick nobody can place is the PM's word lost.
      ...new Set([...carried.queued, ...carried.out].filter((x) => !rowsNamed(i.rows, x.name)).map((x) => `an update names PR-${x.name}, which is no row of the page now. Ask the PM which row they meant`)),
      ...carried.queued.filter(isOther).map((q) => `an update queued PR-${q.name} as "${q.what}", and the page's PR-${q.name} is other work now, so it starts nothing. Ask the PM which row they meant`),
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
  const [go, ...before] = proofs.flatMap(({ proof }) => ('go' in proof ? [proof.go] : [])).sort((a, b) => ms(b.at) - ms(a.at));
  const refused = [...proofs.flatMap(({ p, proof }) => ('why' in proof ? [{ at: p.at, why: proof.why }] : [])), ...ev.unread.filter((u) => u.again).map((u) => ({ at: u.at, why: `${u.line}: print the offer and ask for it again` }))];
  if (!go) return { kind: 'none', ...from(oldest), ...(refused.length ? { why: refused.map((r) => r.why).join('; ') } : {}) };
  return {
    kind: 'live',
    ...from(go.at),
    go: { session: go.session, offer: go.offer, go: go.go, at: go.at, rows: go.rows, listedAt: go.listedAt, ...(before.length ? { earlier: before } : {}) },
    pointer: pointerOf(go),
    // One typed before the go that stands was asked for again, and this is the answer.
    notes: [...state.notes, ...refused.filter((r) => !(ms(r.at) < ms(go.at))).map((r) => `not taken as a newer go, and the older one stands: ${r.why}`)],
  };
}

export const isPaused = (s: Pick<GoState, 'pausedAt' | 'go'>) => !!s.pausedAt && !(ms(s.go?.at) > ms(s.pausedAt));
// A row the PM named since is past the pause.
export const isHeldByPause = (s: Pick<GoState, 'pausedAt' | 'go'>, named?: string) => isPaused(s) && !(ms(named) > ms(s.pausedAt));

// ---- what it covers, and what holds a covered row ---------------------------------------------

// The go that covers a row: the one that stands, or for a row that an earlier one had started and
// that ran on past a newer list (which names only what had not started), that earlier one.
export function goFor(go: Go, row: { id: RowId }, own: Launch[]): Go {
  const lists = (g: Go) => g.rows.some((r) => r.row === row.id);
  return lists(go) ? go : (go.earlier?.find((g) => lists(g) && own.some((l) => l.how === 'go' && ms(l.at) > ms(g.at) && ms(l.at) < ms(go.at))) ?? go);
}

// Undefined when the go covers the row; else why not. A page writes what became of a row after its
// title, so words added there that say it waits or is over take it off the go.
const CHANGED = /\b(?:not now|not yet|not needed|no longer|later|next week|after|until|unless|once|when|only with|waits?|waiting|pending|tbd|hold|held|parked|paused|stop(?:ped)?|blocked|deferred|postponed|do not|don['’]t|needs?|skip(?:ped)?|removed|dropped|cut|out of scope|closed|killed|obsolete|superseded|replaced|moved|folded|rolled into|merge[ds]?|shipped|done|cancell?ed)\b/i;
export function whyNotCovered(go: Go, row: { id: RowId; what: string }): { why: string; by: 'you' } | undefined {
  const o = go.rows.find((r) => r.row === row.id);
  if (!o) return { why: 'it was not on the list your go answered', by: 'you' };
  if (!stillReads(o.what, row.what)) return { why: `its title changed since your go (it read "${o.what}", and reads "${titleOf(row.what)}" now)`, by: 'you' };
  const added = addedTo(o.what, row.what);
  if (CHANGED.test(added)) return { why: `its title says "${added}", added since your go`, by: 'you' };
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
// the PM's to read. A session that was started before the go's list was printed holds nothing: the
// list names the row as one that did not land. One started after it does, however new the go: the
// PM typed on a list that still showed the row as never started. (One that waits for an answer is
// not ready: plan.ts holds its row.)
export function whyNotAgain(go: Go, own: Launch[], f: EndFacts): { why: string; by: 'you' | 'dispatch' } | undefined {
  if (!own.length) return undefined;
  const end = endOf(own[0], f);
  const name = own[0].session ?? 'its session';
  const you = (why: string) => ({ why, by: 'you' as const });
  if (end === 'landed') return you('started before, and its PR has merged');
  if (end === 'going') return you(`started before (${own[0].at}) and still going in ${name}`);
  if (!(ms(own[0].at) > ms(go.listedAt))) return undefined;
  if (end === 'unread') return { why: `started before, and what ${name} is doing was not read`, by: 'dispatch' };
  if (end === 'gone') return you(`started before, and ${name} was closed`);
  if (!f.wakes) return { why: `started before, and whether ${name} reported anything was not read (the \`wakes\` fact)`, by: 'dispatch' };
  if (end === 'spoke') return you(`started before, and ${name} reported and opened no PR`);
  if (end === 'silent') return you(`started before, and ${name} ended with no PR and no word`);
  if (own.filter((l) => ms(l.at) > ms(go.listedAt)).length >= STARTS_UNDER_ONE_GO) return you(`started ${STARTS_UNDER_ONE_GO} times under this go, and neither session finished`);
  return undefined;
}

// ---- the pauses -----------------------------------------------------------------------------

// `path` is the workflow's file; a run without one counts as the CI run the go waits on.
export type MainRun = { id?: number; status?: string; conclusion?: string | null; head_sha?: string; created_at?: string; updated_at?: string; run_attempt?: number; html_url?: string; path?: string };

export type PauseInput = LaunchFacts & {
  now: string;
  state: Pick<GoState, 'go' | 'since' | 'pausedAt' | 'pausedBy' | 'holds'> & Partial<Pick<GoState, 'outs' | 'picks'>>;
  plan: Pick<Plan, 'alias' | 'alarms' | 'verdicts' | 'unread'> & { page?: Pick<Plan['page'], 'forecast' | 'forecastUnread'> };
  mainRuns?: MainRun[]; // main's workflow runs, raw from GitHub, newest page
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  meters?: Meter[];
  metersAt?: string;
  noGo?: boolean; // none can count here: no record, no link to the project, or the public build shipped
};

// `paused` is the PM's own word, and a newer `go <row>` lifts it for that row. `stop` starts
// nothing by itself and tells the PM once, each with what lifts it. `read` starts nothing until the
// dispatcher has read it. `note` is said and holds nothing.
//   offer    one of the stops waits for a new "go project", so its list is printed with it
//   passes   every stop ends by itself, and nobody here is told when: a look ahead is armed
//   brokeAt  when main broke: a row asked for before that was not asked for over it
export type Pauses = { paused?: string; stop: string[]; read: string[]; note: string[]; offer?: true; passes?: true; brokeAt?: string };

// The rows the project has grown by since the PM read their go's list: on the path, on no list they
// said go to, and not there, under way or landed by then. One they asked for by number, one they
// took out and one undone on main they know of. One whose issue is closed is no work.
function grownBy(f: PauseInput): RowId[] {
  const { go, outs, picks } = f.state;
  if (!go) return [];
  const listed = new Set([go, ...(go.earlier ?? [])].flatMap((g) => g.rows.map((r) => r.row)));
  const older = (at?: string) => ms(at) <= ms(go.at);
  return f.plan.verdicts
    .filter((v) => v.row && v.onPath && !listed.has(v.row) && !outs?.has(v.row) && !picks?.has(v.row) && !v.closed && !v.flags.some((x) => ROLLED_BACK.test(x)))
    .filter((v) => {
      const pr = 'pr' in v.state ? f.prs.find((p) => p.number === (v.state as { pr: number }).pr) : undefined;
      const own = f.launches.filter((l) => l.project === f.plan.alias && (normRow(l.row) === v.row || (!!v.issue && l.issue === v.issue)));
      return !older(pr?.createdAt) && !own.some((l) => older(l.at) || /^(?:picked|queued|adhoc)$/.test(l.how ?? ''));
    })
    .map((v) => v.row);
}
export const ROLLED_BACK = /^#\d+ was rolled back/;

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
  if (isPaused(f.state)) out.paused = `you paused it (${f.state.pausedAt}${f.state.pausedBy ? `, with "${f.state.pausedBy}"` : ''}); ${again}`;

  // Newest first. One that was cancelled or skipped says nothing of main.
  const runsOf = (file: string, orNone = false) => (f.mainRuns ?? []).filter((r) => (r.path ? r.path.endsWith(`/${file}`) : orNone)).sort((a, b) => ms(b.created_at) - ms(a.created_at));
  const finished = (runs: MainRun[]) => runs.find((r) => r.status === 'completed' && r.conclusion && !/^(cancelled|skipped)$/.test(r.conclusion));
  const link = (r: MainRun) => (r.html_url ? ` (${r.html_url})` : '');
  const says = (r: MainRun) => `${r.conclusion} at ${(r.head_sha ?? '').slice(0, 9)}${link(r)}`;
  const ci = runsOf('ci.yml', true);
  const done = finished(ci);
  // A failed run on main is run once more by itself (ci-rerun.yml), and reads as one under way then.
  const rerun = ci.find((r) => r.status !== 'completed' && (r.run_attempt ?? 1) > 1);
  const failing = rerun && !(ms(done?.created_at) > ms(rerun.created_at)) ? rerun : done && done.conclusion !== 'success' ? done : undefined;
  const broken = failing && (failing === rerun ? `main may be broken: its newest CI run failed and is being run again${link(failing)}` : `main is broken: its newest finished CI run says ${says(failing)}`);
  // The simulator run holds nothing, so nobody sees it red, or never run, unless this says so.
  // GitHub ends a run no Mac took as a failure with no step run (6 of 6), so a red one names both.
  const sims = runsOf('sim-smoke.yml');
  const sim = finished(sims);
  const askFor = (r: MainRun) => `ask for it again: gh api -X POST repos/danieljmarkii/project-nyx/actions/runs/${r.id ?? '<run id>'}/rerun-failed-jobs`;
  if (sim && sim.conclusion !== 'success') out.note.push(`the simulator run on main says ${says(sim)}. It holds nothing. If steps of it ran, read it, and file what it found if nobody has. If none did, no Mac was free and nothing has run the app since, so ${askFor(sim)}`);
  if (sims[0]?.status === 'completed' && sims[0].conclusion === 'cancelled') out.note.push(`the newest simulator run on main was cancelled${link(sims[0])}: it ran out of time or was stopped, and nothing has run the app since, so ${askFor(sims[0])}`);
  if (f.plan.page?.forecastUnread) out.note.push(`the page's Forecast line gives no number of rows ("${f.plan.page.forecastUnread}"), so nothing says when it is passed. Write it as \`Forecast: 8 rows\``);
  // Nothing starts by itself, so nothing here could stop it. The one thing a go would run into at
  // once is said beside the offer.
  if (!f.state.since) {
    if (broken) out.note.push(`${broken}. A go would start nothing before that is fixed: say so with the offer`);
    return out;
  }
  const one = '"go" and its number starts one row now';
  let ends = 0; // the stops that end by themselves
  const passing = (why: string, when: string) => (ends++, void out.stop.push(`${why}. It starts again by itself once ${when}; ${one}`));
  const asking = (why: string) => ((out.offer = true), void out.stop.push(`${why}; ${again}`));
  if (!done) out.read.push("main's newest finished CI run (the `mainRuns` fact)");
  if (broken) {
    passing(broken, 'a CI run on main passes');
    out.brokeAt = failing!.updated_at ?? failing!.created_at;
  }

  // Two in a row: the two newest launches since the go (or the oldest pick that waits) that have
  // ended, both with nothing.
  const over = f.launches
    .filter((l) => l.project === alias && ms(l.at) > ms(f.state.since))
    .sort((a, b) => ms(b.at) - ms(a.at))
    .map((l) => ({ l, end: endOf(l, f, f.plan.verdicts.find((v) => v.row === normRow(l.row))?.state) }))
    .filter((x) => x.end !== 'going' && x.end !== 'unread')
    .slice(0, 2);
  const nothing: End[] = ['died', 'silent', 'gone'];
  const both = over.length === 2 && over.every((x) => nothing.includes(x.end));
  if (both && !f.wakes) out.read.push('whether the last two sessions reported before they ended (the `wakes` fact, an empty list if none did)');
  else if (both) asking(`two sessions in a row ended with nothing: ${over.map((x) => `PR-${x.l.row} (${x.l.session ?? 'no session'})`).join(', ')}`);

  const asked = f.needsAction ?? {};
  const still = notLanded(alias, f, f.plan);
  const missing = unread({ alias, launches: still, sessions: f.sessions, needsAction: asked });
  if (missing.length) out.read.push(`whether these sessions sit on a prompt: ${missing.join(', ')} (get_session, into \`needsAction\`)`);
  for (const p of findPrompts({ alias, launches: still, sessions: f.sessions, needsAction: asked, titles: f.titles, wakes: f.wakes ?? [] }))
    if (p.kind === 'permission') out.stop.push(`a session is frozen: ${promptLine(p)}`);

  // Its budget (D3, 2026-10-11), on the page or on the decision a row builds. What the PM had read
  // when they said go is not news, so it stops only for a row that came since.
  const grown = grownBy(f);
  const since = (rows: RowId[]) => `new since your go: ${rows.map((r) => `PR-${r}`).join(', ')}`;
  const { page } = f.plan;
  const path = f.plan.verdicts.filter((v) => v.row && v.onPath && !f.state.outs?.has(v.row)).length;
  if (page?.forecast && path > page.forecast && grown.length) asking(`the project passed its forecast: ${page.forecast} rows, and its path holds ${path} (${since(grown)})`);
  for (const a of f.plan.alarms) {
    const its = a.kind === 'forecast' ? grown.filter((r) => a.under.includes(`PR-${r}`)) : [];
    if (its.length) asking(`a decision passed its forecast (${since(its)}): ${a.fork.replace(/\?$/, '')}`);
  }

  const fresh = f.meters?.length && f.metersAt && ms(f.now) - ms(f.metersAt) < METER_STALE ? f.meters : undefined;
  if (!fresh) out.note.push('the weekly usage meters were not read: list_events on this session, kinds ["rate_limit_event"], limit 100; none in it, the same with before_id set to its first_id');
  for (const m of fresh ?? []) {
    const v = meterVerdict(m, f.now);
    if (v) passing(v, 'it is back under its pace, or resets');
  }
  if (ends && ends === out.stop.length) out.passes = true;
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
    const over = fresh && !(ms(at) <= ms(i.pauses.brokeAt)); // asked for with main as it is
    if (i.pauses.read.length || isHeldByPause(i.state, at) || (!over && i.pauses.stop.length)) out.held.push(r);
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
// `daily`: the one after the 07:45 update, which every project posts in the same minute.
export function morningOf(alias: string, live: string[], daily = false): string {
  const at = [...new Set([alias, ...live])].sort().indexOf(alias) % 30;
  return daily ? `08:${String(at).padStart(2, '0')}` : `07:${30 + at}`;
}

// Main broke, and its fix lands in somebody else's session: the first look is this long after.
export const LOOK_AGAIN_MIN = 90;

// ---- the next look -----------------------------------------------------------------------------

// A merge here wakes dispatch. What ends outside this project wakes nobody: a slot another project
// frees, main going green, a claim or a file let go, the morning. So a run that leaves something to
// start books one look, at the soonest time any of it can have changed.
const CHICAGO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// The next time a Chicago clock reads `hhmm` after `from`, on either side of a clock change. It
// counts dates, not hours: a night the clocks go forward is an hour short, and stepping by a day's
// length from late that evening passed over the morning after it.
export function nextAt(hhmm: string, from: string): string {
  const today = Date.parse(`${CHICAGO.format(new Date(ms(from))).slice(0, 10)}T00:00:00Z`);
  for (let day = 0; day < 3; day++) {
    const date = new Date(today + day * DAY).toISOString().slice(0, 10);
    for (const off of [5, 6]) {
      const at = Date.parse(`${date}T${hhmm}:00Z`) + off * HOUR;
      if (CHICAGO.format(new Date(at)) === `${date} ${hhmm}` && at > ms(from)) return new Date(at).toISOString().replace('.000Z', 'Z');
    }
  }
  return from;
}

export type LookInput = {
  now: string;
  minute: string; // this project's own minute of the morning (morningOf)
  starts?: { at: string; why: string }; // rows start in this run, or can and this run starts nothing
  quiet?: string; // the newest start or report here, while a session of this project works
  checks?: boolean; // a session sits idle while its checks run
  note?: string; // when a session whose checks have just ended is sent its note
  brokeAt?: string; // when main broke, while ready rows wait for it
  left: boolean; // the go or a pick still has a row to start
  night: boolean; // ready rows wait for the morning alone
  booked?: string; // this session's own check-in
  update?: string; // the project's next weekday update, which books a look of its own
};
export type Look = { at: string; why: string; booked: boolean };
export function lookAhead(i: LookInput): Look | undefined {
  const plus = (from: string | undefined, min: number) => (from ? ms(from) + min * 60_000 : NaN);
  const wants = [
    i.starts ? { at: ms(i.starts.at), why: i.starts.why } : { at: plus(i.quiet, LOOK_AGAIN_MIN), why: 'no session here has reported since' },
    { at: i.checks ? plus(i.now, CI_WAIT_CHECK_IN_MIN) : NaN, why: 'a session waits for its checks' },
    { at: ms(i.note), why: 'a session may sit idle on checks that have ended' },
    { at: plus(i.brokeAt, LOOK_AGAIN_MIN), why: 'main may be green again' },
    { at: i.left ? ms(nextAt(i.minute, i.now)) : NaN, why: i.night ? 'rows wait for the morning' : 'rows wait, and what they wait for may end without a word here' },
  ]
    .filter((w) => w.at > ms(i.now))
    .map((w) => (isDaytime(new Date(w.at).toISOString()) ? w : { ...w, at: ms(nextAt(i.minute, new Date(w.at).toISOString())) }))
    .sort((a, b) => a.at - b.at);
  const next = wants[0];
  if (!next) return undefined;
  // One that is armed close enough does for it. The update does not where rows only wait out the
  // night: it starts nothing itself.
  const already = [i.booked, i.night ? undefined : i.update].filter((x): x is string => ms(x) > ms(i.now) && ms(x) <= next.at + HOUR).sort((a, b) => ms(a) - ms(b))[0];
  return { at: already ?? new Date(Math.ceil(next.at / 60_000) * 60_000).toISOString().replace('.000Z', 'Z'), why: next.why, booked: !!already };
}
