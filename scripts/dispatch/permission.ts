// A child sitting on a permission prompt (CUL-2903). Pure.
//
// WHY. On 2026-11-22 two children (CUL-2902's fix for a red main, and PR-15) showed
// `status_bucket: blocked` with `post_turn_summary.needs_action: "Approve or deny Bash"`
// from 16:18 to past 18:06 UTC. A child on a permission dialog cannot act: it cannot send
// its `/dispatch wake · stopped`, rename itself `Needs you` or push, so its own signals are
// all silent, and the stalled-child check (stall.ts) covers only a green PR. The one party
// that can see it is the dispatcher, through `get_session`. Every run, wake and check-in
// passes each child's `needs_action` here, and what this returns goes under *Needs you*.

import { isReady } from './board.ts';
import type { Launch, SessionBucket } from './plan.ts';
import { rowLabel, type Wake } from './stall.ts';

// A permission dialog's summary always opens so (`Approve or deny Bash`, every one measured).
// It was any of four words until this stopped a whole project (CUL-3367): a session asking "Do
// you approve the one-line edit to the spec?" is a question, and no dialog. A dialog in words
// this does not know still shows as `blocked`, beside a stop that goes on.
export const PERMISSION = /^\s*approve or deny\b/i;

// What has happened since a session last spoke: pull requests merged, database changes on main (one
// merges only once it is applied). Its title and its last words stay as they were until it is woken,
// and a dispatcher carries both from an earlier read, so each can ask for a thing already done
// (CUL-3703: twelve such lines stood on Record's Board, and the PM was told to ignore it).
export type Since = { merged?: number[]; applied?: string[] };
const ASKS_ONE = /\b(?:merge (?:PR )?#?|apply (?:migration )?)(\d{3,})\b/gi;
const TAIL = /[\s,]*(?:(?:once|when|after) (?:its|the|all) checks (?:are green|pass)|in (?:dispatch|(?:this|that|its|the dispatcher['’]?s?) (?:session|chat)))\.?$/i;
// Only a text that asks for nothing else is over: "merge 1955, and is A or B right?" still asks. One
// that names no number is not known to be done.
export function isPast(asks: string, since: Since = {}): boolean {
  const named = [...asks.matchAll(ASKS_ONE)];
  const done = named.every((m) => (/^merge/i.test(m[0]) ? !!since.merged?.includes(Number(m[1])) : !!since.applied?.includes(m[1])));
  if (!named.length || !done) return false;
  let rest = asks.trim();
  while (TAIL.test(rest)) rest = rest.replace(TAIL, '');
  rest = rest.replace(/\bmerge (?:PR )?#?\d+/gi, 'merge');
  return isReady(rest) || /^(?:merge|apply (?:migration )?\d{3})$/i.test(rest);
}
const titleAsks = (title: string) => /^\s*Needs you · ((?:merge|apply) [^·]+?)\s*(?:·|$)/.exec(title)?.[1];

export type PromptInput = {
  alias: string;
  launches: Launch[];
  sessions: Record<string, SessionBucket>;
  needsAction: Record<string, string | null | undefined>; // session → post_turn_summary.needs_action, raw
  titles?: Record<string, string>; // session → its title, so the PM can find it
  applies?: Record<string, string[]>; // `PR-07` → the numbers of the migrations its open PR adds, not applied yet
  since?: Since;
  wakes: Wake[]; // kept for the caller's shape; a wake never hides a prompt (a stop predates the dialog)
};

export type Prompt = {
  row: string;
  session: string;
  title: string;
  needsAction: string;
  // permission → the dialog's own words; blocked → blocked on wording (or none) this does not know
  kind: 'permission' | 'blocked';
  applies?: string[];
};

// A working child has answered (or never had) the dialog; a gone one cannot be answered.
const mayWait = (bucket?: SessionBucket) => bucket !== 'working' && bucket !== 'gone';

export function findPrompts(input: PromptInput): Prompt[] {
  const out: Prompt[] = [];
  const seen = new Set<string>();
  const launches = input.launches
    .filter((l) => l.project === input.alias && l.session)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  for (const l of launches) {
    const session = l.session!;
    if (seen.has(session)) continue;
    seen.add(session);
    const bucket = input.sessions[session]; // nobody read it: plan.ts asks for it, and it may wait
    if (!mayWait(bucket)) continue;
    const text = (input.needsAction[session] ?? '').trim();
    if (isPast(text, input.since)) continue;
    const base = { row: rowLabel(l), session, title: input.titles?.[session] ?? session, needsAction: text || '(none read)' };
    if (text && PERMISSION.test(text)) out.push({ ...base, kind: 'permission' });
    // Blocked on a wording this does not know, or on none: the child may be on a dialog the
    // regex misses, and a stop it sent earlier says nothing about one opened since, so it is
    // listed whatever its wakes. A child also waiting on its own stop shows twice; that errs loud.
    else if (bucket === 'blocked') {
      const applies = /\b(?:apply|migration|merge)\b/i.test(text) ? input.applies?.[base.row] : undefined;
      out.push({ ...base, kind: 'blocked', ...(applies?.length ? { applies } : {}) });
    }
  }
  return out;
}

// Launched children this project's dispatcher must read, and did not: a missing key reads
// as "no prompt", the quiet answer, so the caller says so instead. It asks only for the ones
// whose answer `findPrompts` would use.
export function unread(input: Pick<PromptInput, 'alias' | 'launches' | 'sessions' | 'needsAction'>): string[] {
  const live = input.launches.filter((l) => l.project === input.alias && l.session && mayWait(input.sessions[l.session]));
  return [...new Set(live.map((l) => l.session!))].filter((s) => !(s in input.needsAction));
}

// A database change is applied by a word typed in the dispatcher's chat. The session that wrote it
// may not apply it, so the PM is never sent there with that word. Anything else it says of it is
// answered there all the same, and only that session can take the answer.
export function promptLine(p: Prompt): string {
  const words = p.applies?.map((n) => `"apply ${n}"`).join(', then ');
  if (words && isReady(p.needsAction)) return `${p.row} — waits for ${words}, typed here and not in its own session: "${p.needsAction}" in "${p.title}" (${p.session})`;
  const what = p.kind === 'permission' ? 'a permission prompt' : 'blocked';
  return `${p.row} — ${what}: "${p.needsAction}" in "${p.title}" (${p.session}); open that session and answer it${words ? `. ${words} itself is typed here, never there` : ''}`;
}

// A session that asks something after its row has merged (CUL-3228). Its row is done, so no other line
// holds it, and the Board said "Needs you: nothing" over it. `launches`: the ones that landed. Its own
// words say it, or the title it gives itself while it waits. Where neither says so and one of the two
// facts was not read, it is `unread`: a missing fact is never "asks nothing". What asks for a merge or an
// apply already done is over. So is a waiting title with no words under it once the session has said it
// merged (a child's last act), unless it names one not done, or the platform says it is blocked.
export const WAITS_TITLE = /^\s*Needs you\b/;
export type Later = { row: string; session: string; title: string; asks: string };
export function askedAfter(input: Pick<PromptInput, 'launches' | 'sessions' | 'needsAction' | 'titles' | 'since'> & { wakes?: Wake[] }): { asked: Later[]; unread: string[] } {
  const asked: Later[] = [];
  const unread: string[] = [];
  for (const session of new Set(input.launches.flatMap((l) => l.session ?? []))) {
    const bucket = input.sessions[session];
    if (!mayWait(bucket)) continue;
    const said = (input.needsAction[session] ?? '').trim();
    const asks = isPast(said, input.since) ? '' : said;
    const title = input.titles?.[session] ?? '';
    const last = (input.wakes ?? []).filter((w) => w.session === session).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0];
    const names = titleAsks(title);
    const ended = bucket !== 'blocked' && last?.kind === 'merged' && session in input.needsAction;
    const waits = WAITS_TITLE.test(title) && (names ? !isPast(names, input.since) : !ended);
    if (asks || waits) asked.push({ row: rowLabel(input.launches.find((l) => l.session === session)!), session, title: title || session, asks: asks || 'it does not say what' });
    else if (!bucket || !(session in input.needsAction) || !title) unread.push(session);
  }
  return { asked, unread };
}
