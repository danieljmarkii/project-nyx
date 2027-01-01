// This session's own record (CUL-3367, R2 and R6): what the running dispatcher can say
// about itself with nothing copied by hand.
//
// Claude Code writes every turn of a session to one file on the machine that runs it. The
// file outlives a shortening of the session, but a machine that replaces another gets it back
// only from the last shortening on, and hands the session its last message again under the
// time of the new machine (both measured 2026-12-26: a message typed a day and a half
// earlier). So the record says where it begins, the posted updates are the memory (status.ts),
// and whatever starts work is dated by the platform's copy (go.ts). It decides nothing:
//
//   shown    what was put before this session since the platform last shortened it, and nothing
//            when it never did. It gives a command back as far as its own limit and no further
//            (60,000 characters where it was measured; dispatch.md is half as long again), and
//            after 16 of 19 shortenings nobody opened that file again. `unreadFrom` holds a rule
//            file against it line by line: an outline, the last page alone and a mention in
//            passing all look like the file and are not.
//   events   the platform's copies of messages, as `get_event` answered them here. These
//            are the ONLY thing that proves a go (go.ts): the platform stamps who typed a
//            turn, no session can write that stamp, and an answer belongs to the session
//            the call named (a wrong one answers `event not found`).
//   turns    what looks typed and what this session said, in order. They FIND the go and
//            the offer it answers. They never prove either.
//   created  the sessions this one started, which no update may carry yet.
//   sent     what it sent other sessions, less what was refused: a pointer to an answer goes once
//            (answer.ts).
//   meters   the newest weekly usage reading `list_events` returned.
//
// STATED BLIND SPOTS (C-38):
//   - A session could write to its own record on purpose. This stops a wrong copy, a
//     confused pointer and a message pretending to be the PM's, not a forger with a shell.
//   - An answer the harness moved to a file for its size is not in the record, so it reads
//     as not read, which holds the go rather than proving it.
//   - The record's shape is Claude Code's, not ours. A change to it reads as nothing found,
//     and every reader of this module says so in words instead of guessing.

import * as fs from 'node:fs';
import * as path from 'node:path';

// A time as the updates and the facts write it, or nothing when no clock ever read it: `T24:10`
// and February 30 are refused, and milliseconds are written only when there are some.
export function utc(s?: string | null): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:Z|\+00:00)$/.exec((s ?? '').trim());
  const at = m ? new Date(`${m[1]}:${m[2] ?? '00'}.${(m[3] ?? '').slice(0, 3).padEnd(3, '0')}Z`) : undefined;
  if (!at || Number.isNaN(at.getTime())) return undefined;
  const iso = at.toISOString();
  return iso.startsWith(m![1]) ? iso.replace('.000Z', 'Z') : undefined;
}

type Stamp = {
  client_platform?: string;
  inbound_origin?: string;
  text_not_typed?: boolean;
  isSynthetic?: boolean;
  session_id?: string;
  parent_tool_use_id?: string | null;
  message?: { role?: string; content?: unknown };
};
type Side = { uuid?: string; internal_anthropic_catchall?: Stamp };

// One event as the platform returns it (`ccr.data[]`), untouched.
export type RawEvent = { created_at?: string; user?: Side; assistant?: Side };

// `stamp`: the time it came with, where the record's own order moved `at` past it.
export type Turn = { uuid: string; at: string; stamp?: string; who: 'person' | 'session'; text: string };

// `name` is ours: `week` for the plan's own meter, `week:<id>` for a second one beside it.
export type Meter = { name: string; used: number; resetsAt: number; status?: string };

// How far back one session's messages were listed here: `from` is the oldest one returned,
// `next` the cursor of the page before it (none when that was the last), `unread` the limit of
// a page whose answer never reached the record (it was too large to keep), `pages` how many it took.
export type Listing = { at: string; from?: string; next?: string; unread?: number; pages?: number };

// A session this one started: the row or issue its prompt names, and the project its tag does.
export type Created = { session: string; at: string; slug?: string; branch?: string; row?: string; issue?: string };

export type SessionRecord = {
  whole: boolean; // it begins where the session did
  from?: string; // its first line's time
  shown?: string;
  given?: string; // of `shown`, the commands the platform gave back: what this session was started to do
  events: Map<string, RawEvent>; // `${session} ${uuid}`
  missing: Set<string>; // the same key, for a read the platform answered with nothing
  listed: Map<string, Listing>; // its user messages
  listedSaid: Map<string, Listing>; // what it said
  turns: Turn[]; // in order, each later than the one before it
  created: Created[];
  sent: { session: string; message: string; at: string }[];
  meters: Meter[];
  metersAt?: string;
};

export const eventKey = (session: string, uuid: string) => `${session} ${uuid}`;

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).filter(Boolean).join('\n');
}

type Line = {
  type?: string;
  subtype?: string;
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { content?: unknown };
  attachment?: { type?: string; prompt?: unknown; source_uuid?: string; commandMode?: string; origin?: { kind?: string }; skills?: { content?: string }[] };
};
type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown };

const READS = /^mcp__claude-code-remote__(get_event|list_events|create_session)$/;
const SENDS = 'mcp__claude-code-remote__send_message';
const typed = (o?: { kind?: string }) => !o || o.kind === undefined || o.kind === 'human';

// The JSON inside a read's answer. Another session's events come wrapped in a tag that says
// they are untrusted; what is inside is the same object.
type Page = { data?: unknown[]; first_id?: string; has_more?: boolean; id?: string; created_at?: string };
function answer(content: unknown): Page | undefined {
  const t = textOf(content);
  const from = t.indexOf('{"ccr":');
  if (from < 0) return undefined;
  try {
    return (JSON.parse(t.slice(from, t.lastIndexOf('}') + 1)) as { ccr?: Page }).ccr;
  } catch {
    return undefined;
  }
}

function metersOf(ev: unknown): Meter[] {
  const info = (ev as { rate_limit_event?: { internal_anthropic_catchall?: { rate_limit_info?: Record<string, unknown> } } })?.rate_limit_event?.internal_anthropic_catchall?.rate_limit_info;
  if (!info) return [];
  const out: Meter[] = [];
  const week = (info.unifiedWindows as Record<string, { utilization?: unknown; resetsAt?: unknown; status?: unknown }> | undefined)?.seven_day;
  if (typeof week?.utilization === 'number' && typeof week.resetsAt === 'number') out.push({ name: 'week', used: week.utilization, resetsAt: week.resetsAt, ...(typeof week.status === 'string' ? { status: week.status } : {}) });
  const others = (info.usageScopes as { others?: Record<string, { utilization?: unknown; resets_at?: unknown; at_limit?: unknown }> } | undefined)?.others ?? {};
  for (const [id, m] of Object.entries(others))
    if (typeof m?.utilization === 'number' && typeof m.resets_at === 'number') out.push({ name: `week:${id}`, used: m.utilization, resetsAt: m.resets_at, ...(m.at_limit === true ? { status: 'at_limit' } : {}) });
  return out;
}

// The template's own words (dispatch.md step 5): the row in the prompt's first line or the
// branch, the issue in "Your spec is", the project in the tag.
function createdFrom(input: Record<string, unknown>): Omit<Created, 'session' | 'at'> {
  const text = (x: unknown) => (typeof x === 'string' ? x : '');
  const branch = /^claude\/\S+$/.exec(text(input.outcome_branch))?.[0];
  const first = text(input.prompt).split('\n')[0];
  const row = /-pr(\d{2}[a-z]?)-/.exec(branch ?? '')?.[1] ?? /\bPR-(\d{2}[a-z]?)\b/.exec(first)?.[1];
  const issue = /^\s*Your spec is (CUL-\d+)/m.exec(text(input.prompt))?.[1] ?? /\bCUL-\d+\b/.exec(first)?.[0];
  const slug = (Array.isArray(input.tags) ? input.tags : []).map((t) => /^dispatch:(.+)$/.exec(text(t))?.[1]).find(Boolean);
  return { ...(slug ? { slug } : {}), ...(branch ? { branch } : {}), ...(row ? { row } : {}), ...(issue ? { issue } : {}) };
}

// What one line of the record put before the session: a command the platform gave back or was
// asked for again, or an answer as the session got it. A long one it is only shown the start of,
// and the record keeps more of that beside it (`toolUseResult`), which nobody saw.
function shownIn(raw: string): string[] {
  let l: Line;
  try {
    l = JSON.parse(raw) as Line;
  } catch {
    return [];
  }
  if (l.isSidechain) return [];
  if (l.attachment?.type === 'invoked_skills') return (l.attachment.skills ?? []).map((s) => s.content ?? '');
  const results = ((Array.isArray(l.message?.content) ? l.message!.content : []) as Block[]).filter((b) => b?.type === 'tool_result');
  return results.length ? results.map((r) => textOf(r.content)) : l.isMeta ? [textOf(l.message?.content)] : [];
}

// What a shortened session has yet to read again of the command it runs, in words, or nothing. A file it
// only looked into is not one it runs. STATED BLIND SPOT: one whose command did not come back at all.
export const READ_AGAIN = (gaps: string[]) => `this chat was shortened, and its rules did not all come back. Read ${gaps.join(', and ')} before you do anything else.`;
export const gapOf = (shown: string, name: string, file: string): string[] => {
  const from = unreadFrom(shown, file);
  return from ? [`.claude/commands/${name} from line ${from} to its end`] : [];
};
export function rulesUnread(rec: Pick<SessionRecord, 'shown' | 'given'>, read: (name: string) => string): string | undefined {
  const { shown, given } = rec;
  if (shown === undefined || !given) return undefined;
  const gaps = ['dispatch.md', 'sweep.md'].flatMap((name) => {
    const file = read(name);
    const title = file.split('\n').find((l) => l.startsWith('# '));
    return title && given.split('\n').includes(title) ? gapOf(shown, name, file) : [];
  });
  return gaps.length ? READ_AGAIN(gaps) : undefined;
}

// The first line of a rule file that `shown` does not hold whole, so where to read on from: the
// line the platform's copy was cut in, as a rule. A command comes without the lines above its
// title, and a line too short to say a rule is no sign of anything.
export function unreadFrom(shown: string, file: string): number | undefined {
  const lines = file.split('\n');
  const title = lines.findIndex((l) => l.startsWith('# '));
  const at = lines.findIndex((l, i) => i >= title && l.length > 20 && !shown.includes(l));
  return at < 0 ? undefined : at + 1;
}

export function parseRecord(lines: Iterable<string>): SessionRecord {
  const rec: SessionRecord = { whole: false, events: new Map(), missing: new Set(), listed: new Map(), listedSaid: new Map(), turns: [], created: [], sent: [], meters: [] };
  const calls = new Map<string, { session?: string; event?: string; before?: string; limit?: number; users: boolean; said: boolean; create?: Record<string, unknown> }>();
  const sends = new Map<string, { session: string; message: string; at: string }>();
  let begun = false;
  let last = -1;
  let since: string[] | undefined; // the lines after the last shortening that may hold what it was shown
  // A restarted machine is handed its last message again, and writes it a second time. The
  // first copy is where it was typed; the second would sit after offers it never answered.
  const heard = new Set<string>();
  const turn = (t: Turn) => {
    if (heard.has(t.uuid)) return;
    heard.add(t.uuid);
    // The order is the record's; a time that disagrees with it moves up to the next millisecond.
    const at = new Date(t.at).getTime();
    last = at > last ? at : last + 1;
    rec.turns.push(last === at ? t : { ...t, at: new Date(last).toISOString(), ...(at ? { stamp: t.at } : {}) });
  };
  for (const raw of lines) {
    // Most of a record is tool output. Only the lines this module reads are parsed.
    const reply = raw.includes('"tool_result"');
    if (reply || raw.includes('"invoked_skills"') || raw.includes('"isMeta":true')) since?.push(raw);
    if (reply ? !raw.includes('ccr') && !raw.includes(' not found') && !raw.includes('exceeds maximum allowed') && !raw.includes('"is_error":true') : !/"type":"(assistant|user|attachment|system)"/.test(raw)) continue;
    let l: Line;
    try {
      l = JSON.parse(raw) as Line;
    } catch {
      continue; // the line being written now
    }
    if (l.isSidechain) continue;
    const at = l.timestamp ?? '';
    if (at) rec.from ??= at;
    // A session's first line has no parent. One that starts in the middle, so at a shortening,
    // names a parent that is not here or is that shortening's own mark.
    if (!begun && l.parentUuid !== undefined) {
      begun = true;
      rec.whole = l.parentUuid === null && l.subtype !== 'compact_boundary';
      if (!rec.whole) since = [raw];
    }
    if (l.type === 'system' && l.subtype === 'compact_boundary') {
      since = [];
      continue;
    }
    if (l.type === 'assistant') {
      for (const b of (Array.isArray(l.message?.content) ? l.message!.content : []) as Block[]) {
        if (b.type === 'tool_use' && b.id && b.name === SENDS) sends.set(b.id, { session: String(b.input?.session_id ?? ''), message: String(b.input?.message ?? ''), at });
        if (b.type !== 'tool_use' || !b.id || !READS.test(b.name ?? '')) continue;
        const kinds = b.input?.kinds;
        calls.set(b.id, { ...(b.name!.endsWith('create_session') ? { create: b.input ?? {} } : {}), session: b.input?.session_id as string | undefined, event: b.input?.event_uuid as string | undefined, before: b.input?.before_id as string | undefined, limit: b.input?.limit as number | undefined, users: !Array.isArray(kinds) || kinds.includes('user'), said: !Array.isArray(kinds) || kinds.includes('assistant') });
      }
      const text = textOf(((Array.isArray(l.message?.content) ? l.message!.content : []) as Block[]).filter((b) => b.type === 'text'));
      if (text.trim() && l.uuid) turn({ uuid: l.uuid, at, who: 'session', text });
      continue;
    }
    // A message that lands while the session is working is kept as an attachment, which
    // names the message it came from.
    if (l.type === 'attachment') {
      const a = l.attachment;
      if (a?.type !== 'queued_command' || a.commandMode === 'task-notification' || !typed(a.origin)) continue;
      const text = textOf(a.prompt);
      const uuid = a.source_uuid ?? l.uuid;
      if (text.trim() && uuid) turn({ uuid, at, who: 'person', text });
      continue;
    }
    if (l.type !== 'user') continue;
    const blocks = (Array.isArray(l.message?.content) ? l.message!.content : []) as Block[];
    const results = blocks.filter((b) => b?.type === 'tool_result');
    if (!results.length) {
      const text = textOf(l.message?.content);
      if (text.trim() && l.uuid && !l.isMeta && !l.isCompactSummary && typed(l.origin)) turn({ uuid: l.uuid, at, who: 'person', text });
      continue;
    }
    for (const r of results) {
      if (r.is_error) sends.delete(r.tool_use_id ?? '');
      const call = calls.get(r.tool_use_id ?? '');
      const page = answer(r.content);
      if (call?.create && page?.id) rec.created.push({ session: page.id, at: utc(page.created_at) ?? at, ...createdFrom(call.create) });
      if (!call?.session) continue;
      const data = page?.data;
      if (!call.event) for (const map of [...(call.users ? [rec.listed] : []), ...(call.said ? [rec.listedSaid] : [])]) {
        // A page asked for with `before_id` carries the list on; any other starts it again.
        const prior = call.before ? map.get(call.session) : undefined;
        const oldest = [...(prior?.from ? [prior.from] : []), ...((data ?? []) as RawEvent[]).map((e) => e.created_at ?? '').filter(Boolean)].sort((x, y) => new Date(x).getTime() - new Date(y).getTime())[0];
        map.set(call.session, { at: prior?.at ?? at, ...(prior ? { pages: (prior.pages ?? 1) + 1 } : {}), ...(oldest ? { from: oldest } : {}), ...(data ? (page!.has_more && page!.first_id ? { next: page!.first_id } : {}) : { unread: call.limit ?? 20, ...(call.before ? { next: call.before } : {}) }) });
      }
      if (!data) {
        if (call.event && /(?:event|session) not found/i.test(textOf(r.content))) rec.missing.add(eventKey(call.session, call.event));
        continue;
      }
      for (const ev of data as RawEvent[]) {
        const uuid = ev.user?.uuid ?? ev.assistant?.uuid;
        if (uuid) rec.events.set(eventKey(call.session, uuid), ev);
        const meters = metersOf(ev);
        if (meters.length) {
          rec.meters = meters;
          rec.metersAt = (ev as { created_at?: string }).created_at ?? at;
        }
      }
    }
  }
  rec.sent = [...sends.values()];
  if (since) {
    rec.shown = since.flatMap(shownIn).join('\n');
    rec.given = since.filter((l) => l.includes('"invoked_skills"')).flatMap(shownIn).join('\n');
  }
  return rec;
}

// ---- the shell: find this session's file and read it ----------------------------------

type Env = Record<string, string | undefined>;

// The id the platform and the status updates use; the environment writes it `cse_…`.
export function ownSession(env: Env): string | undefined {
  return env.CLAUDE_CODE_REMOTE_SESSION_ID?.replace(/^cse_/, 'session_');
}

export function ownRecordFile(env: Env): string | undefined {
  const id = env.CLAUDE_CODE_SESSION_ID;
  if (!id || !/^[\w-]+$/.test(id) || !env.HOME) return undefined;
  const root = path.join(env.HOME, '.claude', 'projects');
  try {
    return fs.readdirSync(root).map((d) => path.join(root, d, `${id}.jsonl`)).find((f) => fs.existsSync(f));
  } catch {
    return undefined;
  }
}

function* linesOf(buf: Buffer): Generator<string> {
  for (let from = 0; from < buf.length; ) {
    const nl = buf.indexOf(10, from);
    const to = nl < 0 ? buf.length : nl;
    yield buf.toString('utf8', from, to);
    from = to + 1;
  }
}

// Undefined when there is no record to read: outside a cloud session, or a shape this does
// not know. Callers say "not read" and hold what needed it.
export function readOwnRecord(env: Env): SessionRecord | undefined {
  const file = ownRecordFile(env);
  if (!file) return undefined;
  try {
    return parseRecord(linesOf(fs.readFileSync(file)));
  } catch {
    return undefined;
  }
}
