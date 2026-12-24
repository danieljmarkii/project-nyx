// This session's own record (CUL-3367, R2 and R6): what the running dispatcher can say
// about itself with nothing copied by hand.
//
// Claude Code writes every turn of a session to one file on the machine that runs it. The
// file outlives a shortening of the session and a restart of the machine (both measured
// 2026-12-24), so it is the one memory a long dispatcher keeps. This module reads four
// things from it and decides nothing:
//
//   tokens   what the newest turn carried, for the hand off (status.ts). The meter the
//            facts used to carry was a number the session copied, and a copy can be skipped.
//   events   the platform's copies of messages, as `get_event` answered them here. These
//            are the ONLY thing that proves a go (go.ts): the platform stamps who typed a
//            turn, no session can write that stamp, and an answer belongs to the session
//            the call named (a wrong one answers `event not found`).
//   turns    what looks typed and what this session said, in order. They FIND the go and
//            the offer it answers. They never prove either.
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

export type Turn = { uuid: string; at: string; who: 'person' | 'session'; text: string };

// `name` is ours: `week` for the plan's own meter, `week:<id>` for a second one beside it.
export type Meter = { name: string; used: number; resetsAt: number; status?: string };

export type SessionRecord = {
  tokens?: number;
  events: Map<string, RawEvent>; // `${session} ${uuid}`
  missing: Set<string>; // the same key, for a read the platform answered with nothing
  listed: Map<string, string>; // session → when its messages were last listed here
  turns: Turn[];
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
  timestamp?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { content?: unknown; usage?: Record<string, unknown> };
  attachment?: { type?: string; prompt?: unknown; source_uuid?: string; commandMode?: string; origin?: { kind?: string } };
  compactMetadata?: { postTokens?: number };
};
type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown };

const READS = /^mcp__claude-code-remote__(get_event|list_events)$/;
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const typed = (o?: { kind?: string }) => !o || o.kind === undefined || o.kind === 'human';

// The JSON inside a read's answer. Another session's events come wrapped in a tag that says
// they are untrusted; what is inside is the same object.
function answer(content: unknown): { data?: unknown[] } | undefined {
  const t = textOf(content);
  const from = t.indexOf('{"ccr":');
  if (from < 0) return undefined;
  try {
    return (JSON.parse(t.slice(from, t.lastIndexOf('}') + 1)) as { ccr?: { data?: unknown[] } }).ccr;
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

export function parseRecord(lines: Iterable<string>): SessionRecord {
  const rec: SessionRecord = { events: new Map(), missing: new Set(), listed: new Map(), turns: [], meters: [] };
  const calls = new Map<string, { session?: string; event?: string; users: boolean }>();
  // A restarted machine is handed its last message again, and writes it a second time. The
  // first copy is where it was typed; the second would sit after offers it never answered.
  const heard = new Set<string>();
  const turn = (t: Turn) => {
    if (heard.has(t.uuid)) return;
    heard.add(t.uuid);
    rec.turns.push(t);
  };
  for (const raw of lines) {
    // Most of a record is tool output. Only the lines this module reads are parsed.
    const reply = raw.includes('"tool_result"');
    if (reply ? !raw.includes('ccr') && !raw.includes(' not found') : !/"type":"(assistant|user|attachment|system)"/.test(raw)) continue;
    let l: Line;
    try {
      l = JSON.parse(raw) as Line;
    } catch {
      continue; // the line being written now
    }
    if (l.isSidechain) continue;
    const at = l.timestamp ?? '';
    if (l.type === 'system' && l.subtype === 'compact_boundary') {
      if (typeof l.compactMetadata?.postTokens === 'number') rec.tokens = l.compactMetadata.postTokens;
      continue;
    }
    if (l.type === 'assistant') {
      const u = l.message?.usage;
      if (u) {
        const size = n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens);
        if (size) rec.tokens = size;
      }
      for (const b of (Array.isArray(l.message?.content) ? l.message!.content : []) as Block[]) {
        if (b.type !== 'tool_use' || !b.id || !READS.test(b.name ?? '')) continue;
        const kinds = b.input?.kinds;
        calls.set(b.id, { session: b.input?.session_id as string | undefined, event: b.input?.event_uuid as string | undefined, users: !Array.isArray(kinds) || kinds.includes('user') });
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
      const call = calls.get(r.tool_use_id ?? '');
      if (!call?.session) continue;
      if (!call.event && call.users) rec.listed.set(call.session, at);
      const data = answer(r.content)?.data;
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
