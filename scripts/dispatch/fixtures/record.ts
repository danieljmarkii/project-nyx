// Lines of a session's own record and events as the platform returns them, in the shapes
// measured on real sessions on 2026-12-24 (ids and words replaced).

import type { RawEvent } from '../record.ts';
import type { Post } from '../status.ts';

export const SELF = 'session_01Dispatcher';
export const OLD = 'session_01Predecessor';
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- the record -------------------------------------------------------------------------

const usage = { input_tokens: 3, cache_read_input_tokens: 41_000, cache_creation_input_tokens: 997, output_tokens: 250 };
export const saidLine = (n: number, at: string, text: string, over: object = {}) =>
  JSON.stringify({ type: 'assistant', uuid: id(n), timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text }], usage }, ...over });
export const typedLine = (n: number, at: string, text: string, over: object = {}) =>
  JSON.stringify({ type: 'user', uuid: id(n), timestamp: at, origin: { kind: 'human' }, message: { role: 'user', content: text }, ...over });
// Text that arrives while the session is working.
export const queuedLine = (n: number, at: string, text: string, over: object = {}) =>
  JSON.stringify({ type: 'attachment', uuid: id(n + 9000), timestamp: at, attachment: { type: 'queued_command', prompt: [{ type: 'text', text }], source_uuid: id(n), origin: { kind: 'human' }, commandMode: 'prompt', ...over } });

let calls = 0;
export function callLines(tool: 'get_event' | 'list_events' | 'create_session', input: object, answer: string | object, at = '2026-12-24T16:00:00Z'): string[] {
  const call = `toolu_${++calls}`;
  const text = typeof answer === 'string' ? answer : JSON.stringify({ ccr: answer });
  return [
    JSON.stringify({ type: 'assistant', uuid: id(5000 + calls), timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: `mcp__claude-code-remote__${tool}`, input }], usage } }),
    JSON.stringify({ type: 'user', uuid: id(6000 + calls), timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: [{ type: 'text', text }] }] } }),
  ];
}
const uuidOf = (ev: RawEvent) => ev.user?.uuid ?? ev.assistant?.uuid;
export const readLines = (session: string, ...evs: RawEvent[]) => evs.flatMap((ev) => callLines('get_event', { session_id: session, event_uuid: uuidOf(ev) }, { data: [ev] }));
export const notFoundLines = (session: string, n: number) => callLines('get_event', { session_id: session, event_uuid: id(n) }, 'Error: event not found');

// ---- the platform's copies ----------------------------------------------------------------

type Stamp = NonNullable<NonNullable<RawEvent['user']>['internal_anthropic_catchall']>;
export const webEvent = (n: number, at: string, text: string, session = SELF, over: Partial<Stamp> = {}): RawEvent => ({
  created_at: at,
  user: { uuid: id(n), internal_anthropic_catchall: { client_platform: 'web_claude_ai', message: { content: text, role: 'user' }, parent_tool_use_id: null, session_id: session, ...over } },
});
// A phone's message: blocks, not a string, and it names no session.
export const phoneEvent = (n: number, at: string, text: string, over: Partial<Stamp> = {}): RawEvent => ({
  created_at: at,
  user: { uuid: id(n), internal_anthropic_catchall: { client_platform: 'ios', message: { content: [{ text, type: 'text' }], role: 'user' }, ...over } },
});
// The session's own words: `session_id` is a local id, never the platform's.
export const saidEvent = (n: number, at: string, text: string, over: Partial<Stamp> = {}): RawEvent => ({
  created_at: at,
  assistant: { uuid: id(n), internal_anthropic_catchall: { message: { content: [{ text, type: 'text' }], role: 'assistant' }, parent_tool_use_id: null, session_id: '6b0d5f10-0000-4000-8000-000000000000', ...over } },
});
// The two seeds that look most like a person: a session another session opened, and a
// scheduled task's first turn.
export const SEEDED: Partial<Stamp> = { client_platform: 'claude_code_mcp_seed', inbound_origin: 'mcp_create_session', text_not_typed: true };
export const SCHEDULED: Partial<Stamp> = { client_platform: 'scheduled_trigger', inbound_origin: 'trigger_fire' };

export const meterEvent = (at: string, used: number, resetsAt: number, over: object = {}) => ({
  created_at: at,
  rate_limit_event: { internal_anthropic_catchall: { rate_limit_info: { unifiedWindows: { seven_day: { utilization: used, resetsAt, status: 'allowed' } }, ...over } } },
});

// ---- what a new machine and an update leave (measured 2026-12-26) ---------------------------

// A record's first line says where it begins: a session's own start has no parent, and a record
// that begins in the middle names one that is not in the file, or opens with the mark a
// shortening leaves. A machine that replaces another is given the record from that mark on.
export const FIRST = { parentUuid: null };
export const MIDDLE = { parentUuid: id(8888) };
export const shortenedLine = (at: string) =>
  JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: id(8887), parentUuid: null, timestamp: at, compactMetadata: { preTokens: 367_000, postTokens: 61_000 } });
// What it hands the session in place of all that was said.
export const summaryLine = (at: string, says: string) =>
  JSON.stringify({ type: 'user', uuid: id(8886), timestamp: at, isCompactSummary: true, message: { role: 'user', content: `This session is being continued. ${says}` } });
// The commands it was running, given back after that and cut where the platform's own limit falls.
export const givenBackLine = (at: string, ...contents: string[]) =>
  JSON.stringify({ type: 'attachment', uuid: id(8884), timestamp: at, attachment: { type: 'invoked_skills', skills: contents.map((content, i) => ({ name: `command-${i}`, path: `command-${i}`, content })) } });
// A file the session read, as it came back.
export const fileLine = (at: string, text: string, over: object = {}) =>
  JSON.stringify({ type: 'user', uuid: id(8885), timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_read', content: text }] }, ...over });

// A run's posted update, by its closing lines. `undefined` leaves a line out, as an update from
// before that line existed does.
export const runPost = (at: string, lines: Record<string, string | undefined> = {}): Post => ({
  at,
  body: ['**/dispatch run**', '', ...Object.entries({ Dispatcher: SELF, Teach: 'none', 'Check-in': 'none', Go: 'none', Paused: 'none', 'Left out': 'none', Queued: 'none', 'Read to': 'none', ...lines }).flatMap(([k, v]) => (v === undefined ? [] : [`${k}: ${v}`]))].join('\n'),
});
