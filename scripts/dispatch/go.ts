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
// POINTER to the two (`Go: session_… · offer <id> · go <id>`), so a new dispatcher reads the
// same two messages and needs nothing else.
//
// WHAT IT COVERS is what the PM saw: the rows on the offer whose title still begins with
// the words offered, less any the reply left out. A row added later is not on the list. The
// plan's own rules (plan.ts) still decide when a row is ready, and a row that needs the PM
// (a database change, a server secret, sharing, a brief to react to) starts and then stops.
//
// Pure: the clock, the record and the facts are arguments.
//
// STATED BLIND SPOTS (C-38):
//   - The go covers a row's title, not its build note. A note edited after the go launches
//     as edited; the gate (a database change, a secret, sharing) is read fresh at launch.
//   - Words added at the END of a title do not void the go for it, by design: pages gather
//     them. Words that change its beginning do.
//   - A plain `go` counts when the offer was the last thing said. The session that heard it
//     checks that from its own record; a later dispatcher sees only the two messages, so
//     there it counts when typed within a day of the offer.
//   - The pointer names an offer. A session that wrote an older offer's id by hand would
//     cover that older list; every title is still checked against the page. One that wrote
//     this project's offer beside a go typed for another project in the same session would
//     pass too: finding a go here takes the nearest offer above it, and `check-update` refuses
//     any `Go:` line but the one this run read or found.

import type { Launch, Plan, PrFact, RowState, SessionBucket } from './plan.ts';
import { normRow, type RowId } from './page.ts';
import { findPrompts, promptLine, unread } from './permission.ts';
import { eventKey, textOf, type Meter, type RawEvent, type SessionRecord, type Turn } from './record.ts';
import type { Wake } from './stall.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
const HOUR = 3600_000;
const DAY = 24 * HOUR;

export type OfferRow = { row: RowId; what: string };
export type Pointer = { session: string; offer: string; go: string };
export type Go = Pointer & { at: string; rows: OfferRow[]; except: RowId[] };
export type ProjectRef = { name: string; alias: string; url?: string };

// ---- the offer -------------------------------------------------------------------------

// The end of a project's link, which a rename never changes; two projects never share one.
export function projectKey(url?: string): string | undefined {
  return /linear\.app\/[^/\s]+\/project\/[\w-]*?([0-9a-f]{12})(?![\w-])/i.exec(url ?? '')?.[1].toLowerCase();
}

const WIDTH = 80;
// Marks go, and so do angle brackets: a page's `<NNN>` would vanish when the offer is drawn.
const shown = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`~<>]/g, '').replace(/\s+/g, ' ').trim();
export function clipWhat(what: string): string {
  const t = shown(what);
  if (t.length <= WIDTH) return t;
  return `${t.slice(0, WIDTH).replace(/\s+\S*$/, '')}…`;
}
const bare = (s: string) => shown(s).replace(/[_\\]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim().toLowerCase();
const stillReads = (offered: string, now: string) => {
  const o = bare(offered).replace(/\s*…$/, '');
  return o.length > 0 && bare(now).startsWith(o);
};

export type OfferInput = {
  project: ProjectRef;
  rows: OfferRow[];
  comesBack: { what: string; rows: RowId[] }[]; // what the PM will be asked once its rows have started
  waitsOn: string[]; // rulings and actions only the PM can give, each with the rows it holds
  notYet: RowId[]; // rows whose note dispatch finishes first
  queueOver?: string; // the 30 question limit, when it is passed and the project has not started
};

const HEAD = 'Go project';
const CLOSE = 'Type "go project"';
const label = (r: RowId) => `PR-${r}`;

// Printed whole and unchanged by the dispatcher, last in its message. The reader below takes
// back exactly the header and the row lines; the rest is for the PM.
export function offerBlock(o: OfferInput): string[] {
  const n = o.rows.length;
  const say = [
    'Each starts by itself once what it waits on has merged, 7 AM to 10 PM. A merge the rules hold still comes to you. "pause" stops new ones.',
    ...(o.comesBack.length ? [['Some start, then come back to you:', ...o.comesBack.map((x) => `* ${x.what}: ${x.rows.map(label).join(', ')}`)].join('\n')] : []),
    ...(o.waitsOn.length ? [`These wait for your answer first: ${o.waitsOn.join('; ')}.`] : []),
    ...(o.notYet.length ? [`Dispatch finishes the build notes of ${o.notYet.length === n && n > 1 ? `all ${n}` : o.notYet.map(label).join(', ')} first. That needs nothing from you.`] : []),
    ...(o.queueOver ? [o.queueOver] : []),
  ].flatMap((l) => l.split('\n'));
  return [
    `**${HEAD} · ${o.project.alias}** · ${o.project.url}`,
    '',
    ...o.rows.map((r) => `* ${label(r.row)} · ${clipWhat(r.what)}`),
    '',
    ...say.flatMap((l, i) => (l.startsWith('* ') && say[i + 1]?.startsWith('* ') ? [l] : [l, ''])),
    `**${CLOSE} to start ${n === 1 ? 'it' : n === 2 ? 'both' : `all ${n}`}**${n > 1 ? `, or "go project except ${o.rows[n - 1].row}" to leave one out` : ''}.`,
  ];
}

export type Offer = { project: string; rows: OfferRow[]; last: boolean };
const LEAD = /^[\s>*_`#-]*/;
const CLOSES = /^[\s>*_`#-]*Type ["“'‘]?go project\b/i;
const ROW = /^PR-(\d{2}[a-z]?(?: \+ \d{2}[a-z]?)*) · (.+?)[\s*_`]*$/;

// The newest offer in a message. Marks a session may add around a line (a bullet, bold, a
// code fence) are read past; a line that is not a row is not a row.
export function readOffer(text: string): Offer | undefined {
  const lines = text.split('\n');
  const isHead = (l: string) => l.replace(LEAD, '').startsWith(`${HEAD} ·`) && !!projectKey(l);
  const at = lines.map(isHead).lastIndexOf(true);
  if (at < 0) return undefined;
  const rows: OfferRow[] = [];
  let closed = -1;
  for (let i = at + 1; i < lines.length; i++) {
    if (CLOSES.test(lines[i])) {
      closed = i;
      break;
    }
    const m = ROW.exec(lines[i].replace(LEAD, ''));
    if (m) rows.push({ row: normRow(m[1]), what: m[2] });
  }
  if (!rows.length || closed < 0) return undefined;
  const last = lines.slice(closed + 1).every((l) => !l.replace(/[`\s]/g, ''));
  return { project: projectKey(lines[at])!, rows, last };
}

// ---- the reply -------------------------------------------------------------------------

export type Reply = { kind: 'project'; except: RowId[]; plain: boolean } | { kind: 'other' } | { kind: 'refused'; why: string };

const YES = String.raw`(?:\W*(?:ok(?:ay)?|yes|yep|yeah|sure|please|great|perfect|alright|let'?s|love it)\b)*\W*`;
// It opens the line, or follows something said first ("Looks great, go project"), which is
// then read like any other line.
const GO_PROJECT = new RegExp(`^(?:(.*?)[.!,:]\\s*)?${YES}go project\\b`, 'i');
const GO = new RegExp(`^${YES}go\\b`, 'i');
const HARMLESS = new Set(
  "go project projects all both them these those everything it ahead please yes yep yeah ok okay sure let's lets start now thanks thank you claude and the this that for with w on do every each row rows of your recommendation recommendations recommended great perfect one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(' '),
);
const LEAVE_OUT = new Set('except excluding without minus not skip hold leave but'.split(' '));
const LIMITS = new Set('once after until till if when unless yet later tomorrow tonight monday tuesday wednesday thursday friday saturday sunday wait then first before only just'.split(' '));
// Another verb the dispatcher takes, in the same line: "go project, merge 1819".
const NEXT_VERB = /[\s,.]+(?:and |then )?(?:merge|apply|fix|drop|dismiss|add|close|reopen|unlink|rule)\b[\s\S]*$/i;
// Words anywhere else in the message that may hold the go back, or leave something out.
const HOLDS_BACK = /\b(?:wait|until|till|unless|if|when|once|after|before|pause|stop|don'?t|not|never|hold|skip|except|excluding|without|leave|cancel)\b|\?/i;

const tidy = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

function readWords(words: string, offer: Offer, project: ProjectRef): { except: RowId[] } | { why: string } {
  if (words.includes('?')) return { why: 'it asks a question' };
  const names = new Set(`${project.alias} ${project.name}`.toLowerCase().split(/[^a-z0-9']+/).filter((w) => w && !/^\d/.test(w)));
  const tokens = words.toLowerCase().split(/[\s,&+/]+/).map((t) => t.replace(/^[("'`*_[]+|[)"'`*_\].!:]+$/g, '')).filter(Boolean);
  const except: RowId[] = [];
  let leaving = false;
  for (const [i, t] of tokens.entries()) {
    if (LEAVE_OUT.has(t)) {
      leaving = true;
      continue;
    }
    if (leaving && t === 'out') continue; // "leave 04 out"
    if (LIMITS.has(t)) return { why: `"${t}" puts a condition on it` };
    const row = /^(?:pr-?)?(\d{1,2}[a-z]?)$/.exec(t)?.[1];
    if (row) {
      if (tokens[i - 1] === 'all' && Number(row) === offer.rows.length) continue; // "all 14"
      const id = normRow(row.replace(/^\d(?!\d)/, '0$&'));
      if (!leaving) return { why: `it names ${label(id)} without saying to leave it out` };
      if (!offer.rows.some((r) => r.row.split(' + ').includes(id))) return { why: `${label(id)} is not on that list` };
      except.push(id);
      continue;
    }
    if (!HARMLESS.has(t) && !names.has(t)) return { why: `"${t}" is a word it will not guess at` };
  }
  if (leaving && !except.length) return { why: 'it leaves something out and names no row' };
  return { except };
}

// What a typed message says about the offer above it. Anything the script would have to
// guess at is refused, with the reason, and the dispatcher asks again in one line.
export function readReply(text: string, offer: Offer, project: ProjectRef): Reply {
  const clauses = tidy(text).split(/[\n;·•]+/).map((c) => c.trim()).filter(Boolean);
  const at = clauses.findIndex((c) => GO_PROJECT.test(c));
  if (at < 0) {
    if (/\bgo project\b/i.test(text)) return { kind: 'refused', why: 'the words are inside another sentence' };
    if (clauses.length !== 1 || !GO.test(clauses[0])) return { kind: 'other' };
    const read = readWords(clauses[0].replace(GO, ''), offer, project);
    return 'why' in read ? { kind: 'other' } : { kind: 'project', except: read.except, plain: true };
  }
  const read = readWords(clauses[at].replace(GO_PROJECT, '').replace(NEXT_VERB, ''), offer, project);
  if ('why' in read) return { kind: 'refused', why: read.why };
  const first = GO_PROJECT.exec(clauses[at])![1] ?? '';
  const other = [first, ...clauses.filter((_, i) => i !== at)].find((c) => HOLDS_BACK.test(c));
  if (other) return { kind: 'refused', why: `another line may hold it back ("${other.slice(0, 60)}")` };
  return { kind: 'project', except: read.except, plain: false };
}

// ---- finding it, in this session's own record --------------------------------------------

export type Found = { pointer?: Pointer; turn?: Turn; ignored?: string; pausedAt?: string };

// A pause errs toward stopping: `pause`, a bare `stop`, or a sentence that stops "the go
// project" and asks nothing. The dispatcher reads the rest and posts the pause itself.
const PAUSE = /^\W*(?:(?:ok|okay|please|actually|hey|claude|let'?s)\W+)*(?:pause\b|stop\W*$)/i;
const STOPS_IT = /\b(?:pause|stop|hold|cancel|undo|don'?t|not)\b/i;

export function findGo(turns: Turn[], self: string, project: ProjectRef): Found {
  const key = projectKey(project.url);
  const offers = turns.map((t) => (t.who === 'session' && t.text.includes(HEAD) ? readOffer(t.text) : undefined));
  const out: Found = {};
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.who !== 'person') continue;
    const text = tidy(t.text);
    const names = /\bgo project\b/i.test(text);
    const unread = (why: string) => (out.ignored ??= `"${t.text.trim().slice(0, 80)}" (${t.at}) was not read as the go: ${why}`);
    let o = i - 1;
    while (o >= 0 && !offers[o]) o--;
    const offer = o < 0 ? undefined : offers[o]!;
    const reply = offer && offer.project === key ? readReply(t.text, offer, project) : undefined;
    if (reply?.kind === 'project') {
      let said = i - 1;
      while (said >= 0 && turns[said].who !== 'session') said--;
      // A plain `go` to something else is not this go.
      if (!reply.plain || (said === o && offer!.last)) return { ...out, pointer: { session: self, offer: turns[o].uuid, go: t.uuid }, turn: t };
    }
    if (PAUSE.test(text) || (names && STOPS_IT.test(text) && !text.includes('?'))) out.pausedAt ??= t.at;
    if (reply?.kind === 'refused') unread(reply.why);
    else if (!offer && GO_PROJECT.test(text)) unread('no list of rows was printed above it');
  }
  return out;
}

// ---- the pointer a status update carries ---------------------------------------------------

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const POINTER = new RegExp(`^(session_\\w+) · offer (${UUID}) · go (${UUID})$`);
export function parseGoLine(line?: string): Pointer | undefined {
  const m = POINTER.exec((line ?? '').replace(/`/g, '').trim());
  return m ? { session: m[1], offer: m[2], go: m[3] } : undefined;
}
export const goLine = (p?: Pointer) => `Go: ${p ? `${p.session} · offer ${p.offer} · go ${p.go}` : 'none'}`;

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
export type Proof = { go: Go } | { unread: string[] } | { why: string };

export function proveGo(p: Pointer, read: Reader, project: ProjectRef, now: string): Proof {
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
  const at = ms((typed as RawEvent).created_at);
  const from = ms((offered as RawEvent).created_at);
  if (!(from <= at) || !(at <= ms(now))) return { why: `its go ${p.go} was not typed between the offer and now` };
  const reply = readReply(textOf((typed as RawEvent).user!.internal_anthropic_catchall!.message!.content), offer, project);
  if (reply.kind !== 'project') return { why: `its go ${p.go} does not read as one${reply.kind === 'refused' ? `: ${reply.why}` : ''}` };
  if (reply.plain && (!offer.last || at - from > DAY)) return { why: `its go ${p.go} is a plain "go", and the offer was not the last thing said or is over a day old` };
  return { go: { ...p, at: (typed as RawEvent).created_at!, rows: offer.rows, except: reply.except } };
}

// After the first public build the PM is asked again (ruled 2026-12-24). Their yes is
// written here, in a gate file, so it lands on the PM's own merge.
export const ONE_GO_AFTER_PUBLIC: { on: string; issue: string } | null = null;

// `unread`: the reads that prove it have not been made here. `list` asks for this session's
// own messages, and `blind` says the record itself was not read, so no read can help.
export type GoState =
  | { kind: 'live'; go: Go; pausedAt?: string; ignored?: string }
  | { kind: 'none'; why?: string }
  | { kind: 'unread'; reads: { session: string; event: string }[]; list?: string; blind?: boolean }
  | { kind: 'ended' };

// A phone's message may be kept here under another id than the platform's (nothing measured
// says it is, or is not). When the platform has none by ours, its copy is the typed message
// with the same words in the same two minutes.
const NEAR = 2 * 60_000;
function platformId(rec: SessionRecord, self: string, t: Turn): string | undefined {
  for (const [key, ev] of rec.events) {
    const said = ev.user;
    if (!said?.uuid || key !== eventKey(self, said.uuid) || whyNotTyped(ev, self)) continue;
    if (textOf(said.internal_anthropic_catchall!.message!.content).trim() === t.text.trim() && Math.abs(ms(ev.created_at) - ms(t.at)) < NEAR) return said.uuid;
  }
  return undefined;
}

export function goState(input: {
  project: ProjectRef;
  now: string;
  self?: string;
  record?: SessionRecord;
  carried?: string; // the newest update's `Go:` line that names one
  publicBuild: boolean;
  renewed?: { on: string; issue: string } | null;
}): GoState {
  if (input.publicBuild && !(input.renewed ?? ONE_GO_AFTER_PUBLIC)) return { kind: 'ended' };
  const { record: rec, self } = input;
  if (!rec || !self) return { kind: 'unread', reads: [], blind: true };
  const found = findGo(rec.turns, self, input.project);
  if (found.pointer && found.turn && rec.missing.has(eventKey(self, found.pointer.go))) {
    const id = platformId(rec, self, found.turn);
    if (id) found.pointer = { ...found.pointer, go: id };
    else if (!(ms(rec.listed.get(self)) > ms(found.turn.at))) return { kind: 'unread', reads: [], list: self };
  }
  const carried = parseGoLine(input.carried);
  const pointers = [found.pointer, carried].filter((p, i, all): p is Pointer => !!p && all.findIndex((q) => q && goLine(q) === goLine(p)) === i);
  const read: Reader = (s, u) => rec.events.get(eventKey(s, u)) ?? (rec.missing.has(eventKey(s, u)) ? 'missing' : undefined);
  const proofs = pointers.map((p) => ({ p, proof: proveGo(p, read, input.project, input.now) }));
  // Two different pointers (a newer go typed here, an older one carried) are both read before
  // either counts: which is newer is the platform's to say.
  const reads = proofs.flatMap(({ p, proof }) => ('unread' in proof ? proof.unread.map((event) => ({ session: p.session, event })) : []));
  if (reads.length) return { kind: 'unread', reads };
  const go = proofs.flatMap(({ proof }) => ('go' in proof ? [proof.go] : [])).sort((a, b) => ms(b.at) - ms(a.at))[0];
  if (go) return { kind: 'live', go, ...(found.pausedAt ? { pausedAt: found.pausedAt } : {}), ...(found.ignored ? { ignored: found.ignored } : {}) };
  const why = [found.ignored, ...proofs.map(({ proof }) => ('why' in proof ? proof.why : undefined))].filter(Boolean).join('; ');
  return { kind: 'none', ...(why ? { why } : {}) };
}

// ---- what it covers, and what holds a covered row ---------------------------------------------

// Undefined when the go covers the row; else why not. `out`: the PM left it out on purpose.
export function whyNotCovered(go: Go, row: { id: RowId; what: string }): { why: string; by: 'you' | 'out' } | undefined {
  const o = go.rows.find((r) => r.row === row.id);
  if (!o) return { why: 'it was not on the list your go answered', by: 'you' };
  if (row.id.split(' + ').some((part) => go.except.includes(part))) return { why: 'you left it out of the go', by: 'out' };
  if (!stillReads(o.what, row.what)) return { why: `its title changed since your go (it read "${o.what}")`, by: 'you' };
  return undefined;
}

export type LaunchFacts = { launches: Launch[]; sessions: Record<string, SessionBucket>; prs: PrFact[]; wakes?: Wake[] };
export type End = 'going' | 'landed' | 'died' | 'spoke' | 'silent' | 'gone';

// How one launch ended, by what GitHub and the session list say. A row whose PR the plan
// matched under another branch name has landed or is going, whatever its launch line says.
export function endOf(l: Launch, f: LaunchFacts, row?: RowState): End {
  if (row?.kind === 'merged') return 'landed';
  if (row?.kind === 'open' || row?.kind === 'parked') return 'going';
  const pr = f.prs.find((p) => p.headRef === l.branch);
  if (pr) return pr.state === 'merged' ? 'landed' : pr.state === 'open' ? 'going' : 'gone';
  const bucket = l.session ? f.sessions[l.session] ?? 'gone' : 'gone';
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

// A covered, ready row that was started before. A session that crashed is started again once,
// since the go already covers the row; every other end is the PM's to read. (One that waits for
// an answer is not ready: plan.ts holds its row for that session.)
export function whyNotAgain(go: Go, alias: string, row: RowId, f: LaunchFacts): { why: string; by: 'you' | 'dispatch' } | undefined {
  const own = f.launches.filter((l) => l.project === alias && normRow(l.row) === row).sort((a, b) => ms(b.at) - ms(a.at));
  if (!own.length) return undefined;
  const end = endOf(own[0], f);
  const name = own[0].session ?? 'its session';
  const you = (why: string) => ({ why, by: 'you' as const });
  if (end === 'landed') return you('started before, and its PR has merged');
  if (end === 'going') return you(`started before (${own[0].at}) and still going in ${name}`);
  if (end === 'gone') return you(`started before, and ${name} was closed`);
  if (!f.wakes) return { why: `started before, and whether ${name} reported anything was not read (the \`wakes\` fact)`, by: 'dispatch' };
  if (end === 'spoke') return you(`started before, and ${name} reported and opened no PR`);
  if (end === 'silent') return you(`started before, and ${name} ended with no PR and no word`);
  if (own.filter((l) => ms(l.at) > ms(go.at)).length >= STARTS_UNDER_ONE_GO) return you(`its session crashed ${STARTS_UNDER_ONE_GO} times under this go`);
  return undefined;
}

// ---- the pauses -----------------------------------------------------------------------------

export type MainRun = { status?: string; conclusion?: string | null; head_sha?: string; created_at?: string; html_url?: string };

export type PauseInput = LaunchFacts & {
  now: string;
  go: Go;
  plan: Pick<Plan, 'alias' | 'alarms' | 'verdicts'>;
  pausedAt?: string; // `pause`, typed here or posted as a `**/dispatch pause**` update
  mainRuns?: MainRun[]; // main's CI runs, raw from GitHub, newest page
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  meters?: Meter[];
  metersAt?: string;
};

// `stop` starts nothing and tells the PM once. `read` starts nothing until the dispatcher
// has read it. `note` is said and holds nothing.
export type Pauses = { stop: string[]; read: string[]; note: string[] };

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
  if (f.pausedAt && ms(f.pausedAt) > ms(f.go.at)) out.stop.push(`you paused it (${f.pausedAt}); "go project" starts it again`);

  const done = (f.mainRuns ?? []).filter((r) => r.status === 'completed' && r.conclusion && !/^(cancelled|skipped)$/.test(r.conclusion)).sort((a, b) => ms(b.created_at) - ms(a.created_at))[0];
  if (!done) out.read.push("main's newest finished CI run (the `mainRuns` fact)");
  else if (done.conclusion !== 'success') out.stop.push(`main is broken: its newest finished CI run says ${done.conclusion} at ${(done.head_sha ?? '').slice(0, 9)}${done.html_url ? ` (${done.html_url})` : ''}`);

  // Two in a row: the two newest launches under this go that have ended, both with nothing.
  const ends = f.launches
    .filter((l) => l.project === alias && ms(l.at) > ms(f.go.at))
    .sort((a, b) => ms(b.at) - ms(a.at))
    .map((l) => ({ l, end: endOf(l, f, f.plan.verdicts.find((v) => v.row === normRow(l.row))?.state) }))
    .filter((x) => x.end !== 'going')
    .slice(0, 2);
  const nothing: End[] = ['died', 'silent', 'gone'];
  const both = ends.length === 2 && ends.every((x) => nothing.includes(x.end));
  if (both && !f.wakes) out.read.push('whether the last two sessions reported before they ended (the `wakes` fact, an empty list if none did)');
  else if (both) out.stop.push(`two sessions in a row ended with nothing: ${ends.map((x) => `PR-${x.l.row} (${x.l.session ?? 'no session'})`).join(', ')}`);

  const asked = f.needsAction ?? {};
  const still = notLanded(alias, f, f.plan);
  const missing = unread({ alias, launches: still, sessions: f.sessions, needsAction: asked });
  if (missing.length) out.read.push(`whether these sessions sit on a prompt: ${missing.join(', ')} (get_session, into \`needsAction\`)`);
  for (const p of findPrompts({ alias, launches: still, sessions: f.sessions, needsAction: asked, titles: f.titles, wakes: f.wakes ?? [] }))
    if (p.kind === 'permission') out.stop.push(`a session is frozen: ${promptLine(p)}`);

  for (const a of f.plan.alarms) if (a.kind === 'forecast') out.stop.push(`the project passed its forecast: ${a.fork}`);

  const fresh = f.meters?.length && f.metersAt && ms(f.now) - ms(f.metersAt) < METER_STALE ? f.meters : undefined;
  if (!fresh) out.note.push('the weekly usage meters were not read (list_events on this session, kinds rate_limit_event)');
  for (const m of fresh ?? []) {
    const v = meterVerdict(m, f.now);
    if (v) out.stop.push(v);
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
