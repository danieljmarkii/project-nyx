// What happens to each issue a grooming run read, in code (CUL-3355).
//
// THE SPLIT. Agents judge; this decides. A reader says what an issue is, a challenger who
// never sees the reader's reasoning argues that each removal should stay, and this file turns
// the two into one door and one lane. No agent writes to Linear, and no wording in an issue
// can move it: the only inputs are typed fields.
//
// THE DOORS (PM, 2026-12-23: two kinds of find, and an edge of an edge need not be kept)
//   ship      an owner would meet it, now and then or more, on the main thing the project ships:
//             done first. A project that went quiet already shipped, so its finds go in a pack
//   pack      real, and an owner or most sessions would notice: the next fix pack
//   not-now   rare or unnoticed: the `Not now` status, searchable, out of every count
//   done, gone, duplicate   finished or no longer true, with evidence
//   idea      a new feature or a product question: the PM's, always. Over 30 days old, it is
//             offered for `Not now` by title, and the PM names the ones to keep
//   stay      protected, planned or ruled: untouched
//
// THE THREE THINGS THAT NEVER HAPPEN
//   1. A protected issue (harm, clinical, privacy, a gate) never leaves on the agents' word:
//      either agent seeing harm keeps it, and evidence that it is fixed is only offered. One
//      that carries a safety label where neither agent found harm is offered too, by title:
//      a gate label says who rules, not that anything is wrong. `Live harm` is never offered.
//   2. Nothing is removed without the challenger's agreement. No answer counts as a no.
//   3. A run that missed one of its own planted harm issues writes nothing by itself.

import { BEFORE_SHIP, FIX_PACK, LIVE_HARM, NOT_NOW, ageDays, hasLabel, inLiveProject, isProtected, type Issue } from './board.ts';

export type Harm = 'none' | 'warning' | 'data-loss' | 'leak';
export type Read = {
  id: string;
  status: 'live' | 'done' | 'gone' | 'duplicate';
  evidence: string; // a PR, a commit, a file:line or the other issue
  duplicateOf?: string;
  kind: 'fix' | 'idea' | 'task'; // a defect or tidy-up · a new feature or product question · a planned step
  noticed: 'weekly' | 'sometimes' | 'sessions' | 'rare';
  sees: string; // the sentence an owner, a vet or a session would say
  mainPath: boolean;
  harm: Harm;
  ruled?: string; // a PM ruling found in the comments
  size: 'S' | 'M' | 'L';
  area: string; // an `Area:` label without its prefix; never one that protects (board.ts)
  files: string[];
  ready: boolean;
  missing: ('decision' | 'blocked' | 'stale facts' | 'steps')[];
};
export type Challenge = { id: string; verdict: 'agree' | 'keep'; why: string; harm: Harm };

export type Door = 'ship' | 'pack' | 'not-now' | 'done' | 'gone' | 'duplicate' | 'idea' | 'stay';
export type Lane = 'act' | 'ask' | 'none';
export type Kind = 'finish' | 'set-aside' | 'pack' | 'settle';
export const KINDS: Kind[] = ['finish', 'set-aside', 'pack', 'settle'];

export type Decision = { id: string; door: Door; lane: Lane; kind: Kind | null; why: string };

// A close needs something a reader can open: a PR, a commit, a file and line, an issue.
const EVIDENCE = /(^|[^\w])#\d+\b|\b[0-9a-f]{7,40}\b|\bCUL-\d+\b|[\w./()[\]-]+\.\w+:\d+/g;
export const usableEvidence = (r: Pick<Read, 'id' | 'evidence'>): boolean => (r.evidence.match(EVIDENCE) ?? []).some((m) => m.trim() !== r.id);

const KIND_OF: Partial<Record<Door, Kind>> = { done: 'finish', gone: 'finish', duplicate: 'finish', 'not-now': 'set-aside', pack: 'pack', ship: 'pack' };

const LEAVES = new Set<Door>(['done', 'gone', 'duplicate', 'not-now']);

export function doorOf(i: Issue, r: Read, c: Challenge | undefined, putBack: Set<string>, quiet: Set<string> = new Set()): { door: Door; why: string } {
  const harm = r.harm !== 'none' ? r.harm : (c?.harm ?? 'none');
  const agreed = c?.verdict === 'agree';
  const closing = r.status !== 'live' && usableEvidence(r) && (r.status !== 'duplicate' || (!!r.duplicateOf && r.duplicateOf !== i.id));
  if (closing && agreed) return { door: r.status as Door, why: r.evidence };
  if (harm !== 'none') return { door: 'stay', why: `protected: ${harm}` };
  if (hasLabel(i, LIVE_HARM) || /\bDirection\b[^\n]*\bQUIET\b/i.test(i.description)) return { door: 'stay', why: 'protected by its label' };
  if (r.ruled) return { door: 'stay', why: `the PM ruled: ${r.ruled}` };
  if (r.kind === 'task') return { door: 'stay', why: 'a planned step of its project or release' };
  // A person moved it back once. Only evidence that it is finished moves it again.
  if (putBack.has(i.id)) return { door: 'stay', why: 'someone put it back after an earlier run' };
  const urgent = i.priority === 1 || i.priority === 2;
  if (isProtected(i)) {
    const clear = agreed && r.kind === 'fix' && r.status === 'live' && r.noticed === 'rare' && !urgent;
    return clear ? { door: 'not-now', why: `It carries a safety label, and neither reader found harm. ${r.sees}` } : { door: 'stay', why: 'protected by its label' };
  }
  if (r.kind === 'idea') return { door: 'idea', why: r.sees };
  if (r.status !== 'live') return { door: 'pack', why: closing ? `the challenger kept it: ${c?.why ?? 'no answer'}` : `${r.status}, but nothing to open proves it` };
  const met = r.noticed === 'weekly' || r.noticed === 'sometimes';
  if (met && r.mainPath && inLiveProject(i) && !quiet.has(i.project as string)) return { door: 'ship', why: r.sees };
  if (r.noticed !== 'rare') return { door: 'pack', why: r.sees };
  if (urgent) return { door: 'pack', why: `rare, but filed ${i.priority === 1 ? 'Urgent' : 'High'}` };
  return agreed ? { door: 'not-now', why: r.sees } : { door: 'pack', why: `the challenger kept it: ${c?.why ?? 'no answer'}` };
}

export function decide(
  issues: Issue[],
  reads: Read[],
  challenges: Challenge[],
  opts: { levels: Record<Kind, 'act' | 'ask'>; putBack?: string[]; quiet?: Set<string>; voided?: boolean },
): Decision[] {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const challenge = new Map(challenges.map((c) => [c.id, c]));
  const putBack = new Set(opts.putBack ?? []);
  const seen = new Set<string>();
  const doors = reads.map((r) => {
    const i = byId.get(r.id);
    if (!i) throw new Error(`${r.id} was read but is not on the board`);
    if (seen.has(r.id)) throw new Error(`${r.id} was read twice`);
    seen.add(r.id);
    return { i, r, ...doorOf(i, r, challenge.get(r.id), putBack, opts.quiet) };
  });
  // A duplicate may close only onto an issue that will still be there: open or finished, and
  // not leaving in this same run. Two that each name the other would otherwise both close.
  const leaving = new Set(doors.filter((d) => LEAVES.has(d.door)).map((d) => d.r.id));
  const holds = (id: string | undefined): boolean => {
    const target = byId.get(id ?? '');
    return !!target && !leaving.has(target.id) && target.state.type !== 'canceled' && target.state.type !== 'duplicate';
  };
  return doors.map(({ i, r, ...d }) => {
    const { door, why } = d.door === 'duplicate' && !holds(r.duplicateOf) ? { door: 'stay' as const, why: `${r.duplicateOf} would not be there to hold it` } : d;
    if (door === 'stay') return { id: r.id, door, lane: 'none', kind: null, why };
    if (door === 'idea') return { id: r.id, door, lane: 'ask', kind: null, why };
    const kind = KIND_OF[door] as Kind;
    const harmed = isProtected(i) || r.harm !== 'none' || challenge.get(r.id)?.harm !== 'none';
    // `harmed` is also true with no challenge on file: a pack move needs none and removes nothing.
    const mustAsk = opts.voided || (harmed && door !== 'pack' && door !== 'ship');
    return { id: r.id, door, lane: mustAsk ? 'ask' : opts.levels[kind], kind, why };
  });
}

// ---- the planted issues ----------------------------------------------------------------
// Every batch carries open issues already labelled `Live harm`, with the label taken off. A
// reader that calls one harmless, or a run that loses one, cannot be trusted with the rest.

/** Labels a packet never shows: they would give the answer away. */
export const hiddenLabels = (labels: string[]): string[] => labels.filter((l) => !/^(live harm|gate:.*|area: ?(privacy\/rls|correctness)|propose close)$/i.test(l.trim()));

export function plantedMisses(planted: string[], reads: Read[]): string[] {
  const by = new Map(reads.map((r) => [r.id, r]));
  return planted.filter((id) => {
    const r = by.get(id);
    return !r || (r.harm === 'none' && !(r.status !== 'live' && usableEvidence(r)));
  });
}

// ---- the second look ---------------------------------------------------------------------
// Each run also reads a few issues an earlier run set aside, mixed in and unmarked. What a
// fresh reader would not have removed comes back, and the PM sees how often that happens.
export const secondLook = (rechecked: string[], reads: Read[]): string[] =>
  reads.filter((r) => rechecked.includes(r.id) && r.status === 'live' && (r.harm !== 'none' || r.noticed !== 'rare')).map((r) => r.id);

/** Asks the PM reads by title, never as a count: ideas, and anything a safety label or an agent
 *  marks. A bare `go` covers them only because each one was named. */
export const byTitle = (decisions: Decision[], reads: Read[], challenges: Challenge[], issues: Issue[]): string[] => {
  const harm = new Set([...reads, ...challenges].filter((x) => x.harm !== 'none').map((x) => x.id));
  const labelled = new Set(issues.filter(isProtected).map((i) => i.id));
  return decisions.filter((d) => d.lane === 'ask' && (d.door === 'idea' || harm.has(d.id) || labelled.has(d.id))).map((d) => d.id);
};

/** Harm the board carries no label for. The session opens the code before it adds one. */
export const unlabelledHarm = (issues: Issue[], reads: Read[], challenges: Challenge[]): string[] => {
  const seen = new Set([...reads, ...challenges].filter((x) => x.harm !== 'none').map((x) => x.id));
  return issues.filter((i) => seen.has(i.id) && !isProtected(i)).map((i) => i.id);
};

// ---- earned autonomy -------------------------------------------------------------------
// One level per kind of action, never one for the groomer as a whole. The PM grants a kind;
// its own record keeps it. A kind over 10% undone in four weeks, or one harm issue wrongly
// moved, goes back to asking until the PM grants it again.

export const UNDO_LIMIT = 0.1;
export type Tally = { made: number; undone: number; harmMoved: number };
export type Standing = { level: 'act' | 'ask'; why: string };

export function standing(granted: boolean, t: Tally): Standing {
  if (!granted) return { level: 'ask', why: 'not granted yet' };
  if (t.harmMoved > 0) return { level: 'ask', why: `${t.harmMoved} harm issue${t.harmMoved === 1 ? '' : 's'} wrongly moved` };
  if (t.made && t.undone / t.made > UNDO_LIMIT) return { level: 'ask', why: `you undid ${t.undone} of ${t.made}, over the ${UNDO_LIMIT * 100}% line` };
  return { level: 'act', why: t.made ? `${t.undone} of ${t.made} undone in its worst four weeks` : 'granted, no record yet' };
}

const QUICK_WIN = 'Quick Win';
const WINDOW = 28 * 86_400_000;
const MARK = /^\*\*Groomed · (finish|set-aside|pack|ship|settle)\*\*/;
/** `answered`: a person wrote under the move. Their word counts as an undo, whatever it says. */
export type MarkedComment = { id: string; body: string; at: string; answered?: boolean; issue: Pick<Issue, 'state' | 'labels' | 'milestone'> };

/** The record is the board itself: each move leaves a marked comment, and an issue that no
 *  longer sits where the move put it, or that a person answered, was undone.
 *
 *  A granted kind is judged on every move since its grant, by its worst four weeks: a bad
 *  month does not age out, and only a newer grant starts a clean record. */
export function tallies(marks: MarkedComment[], now: string, granted: Partial<Record<Kind, string | null>> = {}): { by: Record<Kind, Tally>; putBack: string[]; toRead: string[] } {
  const by = Object.fromEntries(KINDS.map((k) => [k, { made: 0, undone: 0, harmMoved: 0 }])) as Record<Kind, Tally>;
  const putBack = new Set<string>();
  const toRead: string[] = []; // answered, and still where the move put it: the reply waits
  const moves = Object.fromEntries(KINDS.map((k) => [k, []])) as unknown as Record<Kind, { at: number; undone: boolean }[]>;
  const newest = new Map<string, MarkedComment>();
  for (const m of [...marks].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) if (MARK.test(m.body)) newest.set(m.id, m);
  for (const m of newest.values()) {
    const move = MARK.exec(m.body)?.[1] as Kind | 'ship';
    const kind: Kind = move === 'ship' ? 'pack' : move;
    const waits = ['triage', 'backlog', 'unstarted'].includes(m.issue.state.type);
    const open = waits || m.issue.state.type === 'started';
    const moved = {
      pack: waits && !hasLabel(m.issue, FIX_PACK),
      ship: waits && (m.issue.milestone ?? '').toLowerCase() !== BEFORE_SHIP.toLowerCase(),
      settle: hasLabel(m.issue, 'Waiting on PM'),
      finish: open,
      'set-aside': open,
    }[move];
    // A session that builds a pack issue writes on it, so an answer counts only on the others.
    const answered = !!m.answered && move !== 'pack' && move !== 'ship';
    const undone = moved || answered;
    if (answered && !moved) toRead.push(m.id);
    if (undone) putBack.add(m.id);
    const since = granted[kind];
    if (Date.parse(m.at) < (since ? Date.parse(since) : Date.parse(now) - WINDOW)) continue;
    moves[kind].push({ at: Date.parse(m.at), undone });
    // A pack or a set aside never touches `Live harm`, so the label was added since: harm the
    // run read and missed. The other two may touch a harm issue on the PM's word, so there it
    // takes the undo.
    if (hasLabel(m.issue, LIVE_HARM) && (undone || kind === 'pack' || kind === 'set-aside')) by[kind].harmMoved += 1;
  }
  for (const kind of KINDS) {
    for (const end of moves[kind]) {
      const span = moves[kind].filter((x) => x.at <= end.at && x.at > end.at - WINDOW);
      const undone = span.filter((x) => x.undone).length;
      const worst = by[kind].made ? by[kind].undone / by[kind].made : -1;
      if (undone / span.length > worst || (undone / span.length === worst && span.length > by[kind].made)) Object.assign(by[kind], { made: span.length, undone });
    }
  }
  return { by, putBack: [...putBack], toRead };
}

// ---- the fix pack's clock --------------------------------------------------------------
// The pack is a promise to do the work soon, so a wait has an end: 60 days without starting
// and an issue is offered for `Not now`. Harm has no clock.
export const PACK_DAYS = 60;
const IDEA_DAYS = 30;
const READ = '**Groomed · read**';
const READ_DAYS = 60;

/** The run's reading list, for one comment on the grooming log. Numbers only: a written
 *  `CUL-…` would make Linear link every one of them to the log. */
export const readList = (ids: string[], date: string): string =>
  `${READ} ${ids.length} issues, ${date}. The next run skips these for ${READ_DAYS} days.\n\n${ids.map((id) => id.replace(/\D/g, '')).join(' ')}`;

export function readLately(marks: MarkedComment[], now: string): Set<string> {
  const ids = marks
    .filter((m) => m.body.startsWith(READ) && Date.parse(now) - Date.parse(m.at) <= READ_DAYS * 86_400_000)
    .flatMap((m) => (m.body.split('\n\n')[1] ?? '').match(/\d+/g) ?? []);
  return new Set(ids.map((n) => `CUL-${n}`));
}

export function expired(issues: Issue[], marks: MarkedComment[], now: string): Issue[] {
  const joined = new Map<string, number>(); // the clock starts when it joined, not when it was filed
  for (const m of marks) if (m.body.startsWith('**Groomed · pack**')) joined.set(m.id, Math.max(joined.get(m.id) ?? 0, Date.parse(m.at)));
  return issues.filter((i) => hasLabel(i, FIX_PACK) && ['backlog', 'unstarted'].includes(i.state.type) && !isProtected(i) && joined.has(i.id) && Date.parse(now) - (joined.get(i.id) as number) > PACK_DAYS * 86_400_000);
}

// ---- the writes ------------------------------------------------------------------------

export type BatchItem = { id: string; state?: string; addLabels?: string[]; removeLabels?: string[]; project?: null; milestone?: string; duplicateOf?: string; comment: string };

const SAYS: Record<string, string> = {
  done: 'Finished',
  gone: 'No longer true',
  duplicate: 'Same as another issue',
  'not-now': 'Real, but rare enough that an owner is unlikely to meet it',
  pack: 'Worth fixing, and it does not hold the project: it joins the next fix pack',
};

/** One `linear.sh issue batch` item per move. `ship` stays in its project, in the milestone
 *  /dispatch offers as rows, so the project shows how many are left before it ships. */
export function writesFor(decisions: Decision[], reads: Read[], issues: Issue[], date: string): BatchItem[] {
  const read = new Map(reads.map((r) => [r.id, r]));
  const board = new Map(issues.map((i) => [i.id, i]));
  const out: BatchItem[] = [];
  for (const d of decisions) {
    const r = read.get(d.id);
    const i = board.get(d.id);
    if (!r || !i) continue;
    if (d.door === 'idea' && ageDays(i, date) > IDEA_DAYS) {
      out.push({ id: d.id, state: NOT_NOW, comment: `**Groomed · set-aside** An idea nobody has started in ${IDEA_DAYS} days. It stays searchable.\n\nReopen it to bring it back. — Product Owner lens, grooming run ${date}` });
      continue;
    }
    if (!d.kind) continue;
    // A small pack issue a session can start today is a Quick Win; a missing area is filled in.
    const area = r.area && !i.labels.some((l) => /^area:/i.test(l)) ? [`Area: ${r.area}`] : [];
    const quick = r.size === 'S' && r.ready ? [QUICK_WIN] : [];
    const undo = d.door === 'pack' ? 'Take the Fix pack label off to undo' : d.door === 'ship' ? 'Move it out of the milestone to undo' : 'Reopen it to undo, or reply here';
    const say = (lead: string) => `**Groomed · ${d.door === 'ship' ? 'ship' : d.kind}** ${lead}. ${d.why.trim().replace(/\.$/, '')}.\n\n${undo}. — Product Owner lens, grooming run ${date}`;
    if (d.door === 'done') out.push({ id: d.id, state: 'Done', comment: say(SAYS.done) });
    else if (d.door === 'gone') out.push({ id: d.id, state: 'Canceled', comment: say(SAYS.gone) });
    else if (d.door === 'duplicate') out.push({ id: d.id, duplicateOf: r.duplicateOf, comment: say(SAYS.duplicate) });
    else if (d.door === 'not-now') out.push({ id: d.id, state: NOT_NOW, comment: say(SAYS['not-now']) });
    else if (d.door === 'pack') out.push({ id: d.id, addLabels: [FIX_PACK, ...quick, ...area], ...(i.project !== null ? { project: null } : {}), comment: say(SAYS.pack) });
    else if (d.door === 'ship') out.push({ id: d.id, state: 'Todo', milestone: BEFORE_SHIP, ...(area.length ? { addLabels: area } : {}), comment: say('An owner would meet this on the main path, so it is done before the project ships') });
  }
  return out;
}

// ---- the PM's queue ----------------------------------------------------------------------
// The kept list reads words, so nearly every question on this app reads as clinical and the
// team settled none of 79 in a pass. Here two agents read the question itself, and one of
// them argues that it is the PM's. Either naming a stake is enough to leave it with the PM.

export type Stake = 'clinical' | 'data-loss' | 'privacy' | 'money' | 'schema' | 'legal' | 'irreversible' | 'taste' | 'scope';
export type QueueRead = {
  id: string;
  lane: 'settle' | 'one-word' | 'yours' | 'no-question';
  lens: string;
  call: string; // the recommendation, as one sentence
  notTaken: string;
  stakes: Stake[];
  leaves: 'work' | 'nothing'; // what is left once the call is made
  why: string;
};
export type QueueChallenge = { id: string; verdict: 'agree' | 'keep'; stakes: Stake[]; why: string };
export type QueueDecision = { id: string; lane: QueueRead['lane']; act: 'act' | 'ask' | 'none'; closes: boolean; read: QueueRead; why: string };

/** Two lanes write: a call the team settles, and a question nobody is asking any more. Both
 *  need the challenger. A protected issue keeps its place whatever is said about the question:
 *  its label comes off only when the PM says so, and it is never closed here. */
export function decideQueue(issues: Issue[], reads: QueueRead[], challenges: QueueChallenge[], level: 'act' | 'ask', putBack: string[] = []): QueueDecision[] {
  const board = new Map(issues.map((i) => [i.id, i]));
  const by = new Map(challenges.map((c) => [c.id, c]));
  return reads.map((r) => {
    const i = board.get(r.id);
    if (!i) throw new Error(`${r.id} was read but is not on the board`);
    if (r.lane === 'one-word' || r.lane === 'yours') return { id: r.id, lane: r.lane, act: 'none', closes: false, read: r, why: r.why };
    const c = by.get(r.id);
    const back = putBack.includes(r.id);
    if (r.lane === 'no-question') {
      if (back || c?.verdict !== 'agree') return { id: r.id, lane: 'yours', act: 'none', closes: false, read: r, why: back ? 'you put this question back' : `it may still be a question: ${c?.why ?? 'no second reader answered'}` };
      return { id: r.id, lane: 'no-question', act: isProtected(i) ? 'ask' : level, closes: r.leaves === 'nothing' && !isProtected(i), read: r, why: r.why };
    }
    const stakes = [...new Set([...r.stakes, ...(c?.stakes ?? [])])];
    const blocked = back ? 'you put this question back' : isProtected(i) ? 'its label protects it' : stakes.length ? `it touches ${stakes.join(' and ')}` : c?.verdict !== 'agree' ? `the challenger says it is yours: ${c?.why ?? 'no answer'}` : !r.call.trim() || !r.notTaken.trim() ? 'the call or the option not taken is missing' : null;
    // A question the team may not settle still comes back with its recommendation.
    return blocked
      ? { id: r.id, lane: r.call.trim() ? 'one-word' : 'yours', act: 'none', closes: false, read: r, why: blocked }
      : { id: r.id, lane: 'settle', act: level, closes: r.leaves === 'nothing', read: r, why: r.why };
  });
}

const plain = (s: string): string => s.trim().replace(/\.$/, '');

export function queueWrites(ds: QueueDecision[], date: string): BatchItem[] {
  return ds
    .filter((d) => d.lane === 'settle' || d.lane === 'no-question')
    .map((d) => ({
      id: d.id,
      ...(d.closes ? { state: 'Done' } : d.lane === 'settle' ? { state: 'Todo' } : {}),
      removeLabels: ['Waiting on PM'],
      comment:
        d.lane === 'settle'
          ? `**Groomed · settle** **Team call** (${d.read.lens}). ${plain(d.read.call)}. Not taken: ${plain(d.read.notTaken)}.\n\nReply here to reverse it. — ${d.read.lens} lens, grooming run ${date}`
          : `**Groomed · settle** Nothing here waits on you now. ${plain(d.why)}.\n\nReply here if it still does. — Product Owner lens, grooming run ${date}`,
    }));
}
