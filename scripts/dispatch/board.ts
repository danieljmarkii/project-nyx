// The Board dispatch writes on the plan page, and the parse that refuses a bad one
// (CUL-1615, scope items 2 and 3). Pure.
//
// Two shapes. D4 ("do you open the Board on the page, or read the digests?") was ruled
// the digests on 2026-10-06 (CUL-1622), so `digest` is the CLI's default; `table` stays
// for a run that asks for it:
//   - `table`: today's Board with its three 2026-10-05 defects designed out. Every line is
//     built from parsed cells (no link tag can be split: `| 12 | </pull-request> |`);
//     "waiting on" names only an unmerged PR or the hold itself, never a merged one (PR-61
//     "waiting on PR-53"); every merged PR on a critical path carries its ✓ (the bare
//     "to GA" path that lost five).
//   - `digest`: six lines in the PM's words (Needs you, Running, Next, Unblock, For you,
//     Waves done), no table, no critical-path reprint, plain ids.
// Either way the section is replaced whole, and nothing in it is a link tag.

import type { Starts } from './go.ts';
import { normRow, type RowId } from './page.ts';
import { plainText, questionIn, type Plan, type Verdict } from './plan.ts';
import type { PrMove } from './stall.ts';
import { whoMerged } from '../steward/mergeAsk.ts';

export type BoardShape = 'table' | 'digest';

// The PM's one go (go.ts): whether it is live, when they paused it, what else stops it, and
// whether the offer for one is printed. `settling`: the run is not finished, since a fact, a
// message or the go itself is still to be read, so it asks for no go and no pick yet. `starts`:
// which ready rows this run starts, leaves to the morning or holds. `noGo`: no go can count here,
// so nobody is told to type one. `moves`: whose move each open pull request is; without it (no wake
// was read) each is the PM's. `later`: what sessions ask after their row merged, and `laterUnread` the ones nobody read. Absent, the Board asks for picks and says nothing of it.
export type BoardGo = { live: boolean; paused?: string; stopped?: string; offered?: boolean; settling?: boolean; starts?: Starts; noGo?: boolean; moves?: PrMove[]; later?: { row: string; title: string; asks: string }[]; laterUnread?: string[] };

export type BoardInput = {
  plan: Plan;
  now: string; // the clock, read in the same turn (`date -u`)
  shape: BoardShape;
  go?: BoardGo;
  unblock?: string[]; // this run's unapplied U lines, one clause each (judgment, from step 5b)
  index?: string; // the ruling index issue, `CUL-NNN`
};

const plainIds = (s: string) => s.replace(/<(issue|pull-request)\b[^>]*>([\s\S]*?)<\/\1>/g, '$2');
const cell = (s: string) => plainIds(s).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const md = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

// The page's own words, the first few of them.
const clip = (s: string, n: number) => {
  const words = plainText(s).split(/\s+/);
  return words.length > n ? `${words.slice(0, n).join(' ')}…` : words.join(' ');
};
const QUESTION = /\b(?:CUL-\d+(?: Q-?\d+| ruling \d+)?|[A-Z]{1,4}-?\d+[a-z]?)\b/;

// The hold in a few words, for a Board cell.
export function shortReason(reason: string): string {
  const rules: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^after (PR-\S+), which is no row of this page/, (m) => `${m[1]}, which is no row here`],
    [/^after (CUL-\d+), whose state was not read/, (m) => `${m[1]} (not read)`],
    [/^(#\d+) is filed under its number/, (m) => `${m[1]}, filed under its number`],
    [/^after (.*\bPR-\S+), not merged/, (m) => m[1]],
    [/^after (PR-[\w]+)[^"]* in "/, (m) => `${m[1]} (in order)`],
    [/^one at a time with ((?:PR|CUL)-\w+)/, (m) => `${m[1]} (one at a time)`],
    [/^no more than (\d+) of this project's rows/, (m) => `a free place (${m[1]} at once)`],
    [/^a live claim on (CUL-\d+)/, (m) => `a claim on ${m[1]}`],
    [/^hotspot (\S+) is held by (#\d+)/, (m) => `${m[2]} (${m[1].split('/').filter(Boolean).pop()})`],
    [/^hotspot (\S+) is held by ([^,]+)/, (m) => m[2]],
    [/^(?:hotspot|one at a time) .*(PR-\w+(?: \+ \w+)?), which starts first/, (m) => `${m[1]} (starts first)`],
    [/^a ruling: "(.*)"/, (m) => `your answer to ${QUESTION.exec(questionIn(m[1]))?.[0] ?? clip(questionIn(m[1]), 6)}`],
    [/^a PM action: "(.*)"/, (m) => `you: ${clip(m[1], 8)}`],
    [/^after (CUL-\d+), not done/, (m) => m[1]],
    [/^after (CUL-\d+), and (#\d+), which closed it, was undone/, (m) => `${m[1]} (${m[2]} was undone)`],
    [/^the page gives PR-.* to more than one row/, () => 'its number, given twice'],
    [/^a release gate/, () => 'the release gate'],
    [/^a GA gate/, () => 'a GA gate'],
    [/^(?:a partial or conditional After|a lane or group, not a PR|could not read After item):? "(.*)"/, (m) => `${/\bPM\b/.test(m[1]) ? 'you: ' : ''}"${clip(m[1], 8)}"`],
    [/^PR cell has ✓ with no evidence/, () => 'its tick, which names no PR'],
    [/^its issue waits: \S+ is blocked by (CUL-\d+)/, (m) => m[1]],
    [/^its issue says it waits: "(.*)"/, (m) => `its issue ("${clip(m[1], 8)}")`],
    [/^the core: (.*) not merged$/, (m) => `the core (${clip(m[1], 4)})`],
    [/^a "Ships at \(row\):" line/, () => 'a "Ships at" line on the page'],
    [/^the wave: /, () => 'the wave of fixes'],
    [/^your yes to ship with (.*) open$/, (m) => `your yes on ${m[1]}`],
    [/^waiting on the PM: /, () => 'the PM queue (full)'],
    [/^writes production: /, () => 'production writes (full)'],
    [/^migrations: /, () => 'the migration slot'],
    [/^unmatched/, () => 'an unmatched shipped title'],
    [/^started \S+ in (session_\w+), and what/, (m) => `a look at ${m[1]}`],
  ];
  for (const [re, f] of rules) {
    const m = re.exec(reason);
    if (m) return f(m);
  }
  return reason.split(/\s+/).slice(0, 5).join(' ');
}

// Each hold once. A row its After cell and an order rule both name waits for one thing.
export function shortReasons(reasons: string[]): string[] {
  const all = [...new Set(reasons.map((x) => cell(shortReason(x))))];
  return all.filter((x) => !(x.endsWith(' (in order)') && all.includes(x.slice(0, -' (in order)'.length))));
}

function stateCell(v: Verdict): string {
  switch (v.state.kind) {
    case 'merged':
      return `✓ #${v.state.pr}`;
    case 'open':
      return `in review #${v.state.pr}`;
    case 'parked':
      return `parked #${v.state.pr}`;
    case 'running':
      return `${v.state.onYou ? 'waiting on you in its session' : 'running'} (since ${md(v.state.since)})`;
  }
  if (v.ready) return 'ready';
  return `waiting on ${shortReason(v.reasons[0] ?? 'something unread')}`;
}

function waveLines(plan: Plan): { wave: string; done: number; of: number }[] {
  const out: { wave: string; done: number; of: number }[] = [];
  for (const r of plan.page.rows) {
    if (!r.id) continue;
    let w = out.find((x) => x.wave === r.wave);
    if (!w) out.push((w = { wave: r.wave, done: 0, of: 0 }));
    w.of++;
    if (plan.verdicts.find((v) => v.row === r.id)?.state.kind === 'merged') w.done++;
  }
  return out;
}

const list = (xs: string[]) => (xs.length ? xs.join('; ') : 'nothing');
// A row whose merge was undone: the offer leaves it out, and only its own word starts it.
export const undone = (plan: Plan, row: RowId) => !!plan.verdicts.find((v) => v.row === row)?.flags.some((f) => /^#\d+ was rolled back/.test(f));
const typed = (row: RowId) => `"go ${row.split(' + ')[0]}"`;

// What the PM is asked for beside the pull requests and sessions that wait for them: their go,
// a word about a row it does not start, or a pick. One ask, never the same one twice. A row off
// the path is offered under Next and asked for by nobody: naming it here would put it in front
// of the PM on every run of a project they have already said go to.
// One that a row on the path waits for is asked for: no go starts it, and the project stands still.
export function asksFor(plan: Plan, go?: BoardGo): string[] {
  const of = (r: RowId) => plan.verdicts.find((v) => v.row === r);
  const onPath = (r: RowId) => !plan.page.doneMeans || !!of(r)?.onPath;
  const own = plan.goHeld.filter((h) => h.by === 'you' && onPath(h.row)).map((h) => `PR-${h.row}: ${cell(h.why)} (${typed(h.row)} starts it)`);
  const needed = plan.needed
    .filter((n) => of(n.row)?.ready && !of(n.row)?.closed && !plan.launch.includes(n.row))
    .map((n) => `PR-${n.row}: ${n.by.map((r) => `PR-${r}`).join(', ')} ${n.by.length === 1 ? 'waits' : 'wait'} for it (${typed(n.row)} starts it)`);
  const picks = (plan.page.doneMeans ? plan.recommended : plan.proposal).filter((r) => !of(r)?.closed);
  const past = plan.wave?.ask ?? [];
  const aside = plan.wave?.finished ? plan.wave.aside : [];
  return [
    ...(go?.later ?? []).map((x) => `${x.row} merged, and its session asks: "${cell(x.asks)}" ("${cell(x.title)}")`),
    ...(go?.laterUnread?.length ? [`perhaps an answer: nobody has read whether ${go.laterUnread.join(', ')} asks something after its row merged`] : []),
    ...(aside.length ? [`a yes to ship with ${aside.join(', ')} open ("skip ${aside[0]}")`] : []),
    ...(past.length ? [`which of ${past.length} more fix${past.length === 1 ? '' : 'es'} go out, past the ${plan.wave!.size} the wave holds: ${past.map((x) => x.id).join(', ')} ("go ${past[0].id}" starts one)`] : []),
    ...(go?.paused ? [`${go.noGo ? '"go" and its number starts a row' : '"go project" starts it again'} (you paused it ${md(go.paused)})`] : []),
    ...(go?.stopped ? [`paused: ${cell(go.stopped)}`] : []),
    ...(go?.live ? [...own, ...needed] : go?.offered ? (go.paused ? [] : ['"go project", to start its rows']) : go?.settling ? [] : [...(picks.length ? [`a pick: ${picks.map((r) => `PR-${r}`).join(', ')}`] : []), ...needed]),
  ];
}

// What a session that has stopped waits for the PM to do. A database change is applied, and its PR
// merged, by a word typed in the dispatcher's chat: the session that wrote it may do neither. That
// word is asked for only where all the session says is that it is ready for it. Any other reason is
// printed as it stands: "the migration can lose rows", and "do not apply yet", are no migration to
// apply. A merge the page holds names what holds it, unless that is only the word the line asks for;
// what its session says became of that gate ("... FAIL, B1 open") is never dropped for the page's words.
const READY = new RegExp(
  [
    '', // nothing said: its pull request is green and its session is done with it
    String.raw`(?:(?:is |still )?(?:waiting|waits?|held) (?:on|for)|ready (?:for|to)|needs?) (?:(?:(?:the )?(?:PM|you)(?:['’]s| to type| to|:)?|your) )?["“'\x60]?(?:merge|apply)(?: (?:migration )?\d{3})?["”'\x60]?(?:,? (?:then|and) (?:(?:the )?(?:PM(?:['’]s)? )?)?merge)?`,
    String.raw`(?:(?:reply with|type|say) )?["“'\x60]?apply (?:migration )?\d{3}["”'\x60]?(?:,? (?:then|and) (?:(?:the )?(?:PM(?:['’]s)? )?)?merge)?`,
    String.raw`(?:reply with|type|say) ["“'\x60]?merge["”'\x60]?`,
    String.raw`(?:the )?migration(?: \d{3})? (?:is )?ready(?: (?:to|for) (?:be applied|apply))?`,
    String.raw`(?:the )?migration(?: \d{3})?(?: in #\d+)? (?:waits|is waiting) (?:on|for) (?:the )?PM`,
  ].map((x) => `^(?:(?:the )?(?:PR|#\\d+) (?:is )?(?:green|open|ready)(?: and ready)?, )?${x}\\.?$`).join('|'),
  'i',
);
export const isReady = (why: string) => READY.test(why);
const ONLY_THE_APPLY = /^merge gate: (?:the PM(?:['’]s| types) )?`?apply [^\s`;]+`?$/i;
const gatesOf = (v?: Verdict) => v?.flags.filter((f) => f.startsWith('merge gate') && !ONLY_THE_APPLY.test(f)) ?? [];
export function moveLine(m: PrMove, v?: Verdict): string {
  const why = (m.reason ?? '').trim();
  const gate = gatesOf(v).map((f) => `, ${f}`).join('');
  const pr = `#${m.pr}${m.conflict ? ', in conflict with main' : ''}`;
  // The page's gate said again is no news, but where a database change waits behind it, no word to type is asked for.
  const said = /^merge gate\b:?\s*(.*?)\.?$/i.exec(why);
  const known = !!said && !!gate && !v?.applies?.length && plainText(gate).toLowerCase().includes(plainText(said[1]).toLowerCase());
  // One started beside the page has no row that says what it applies: its own words are all there is.
  if ((!isReady(why) && !known) || (!v && /\b(?:migration|apply)\b/i.test(why))) return `${m.row} waits for you (${pr}: ${cell(why)})`;
  if (v?.applies?.length) return `${m.row} (${pr}${gate}): ${gate ? 'not before that is met, ' : ''}type ${v.applies.map((n) => `"apply ${n}"`).join(', then ')} in the dispatcher's chat`;
  return gate ? `${m.row} (${pr}${v!.state.kind === 'parked' ? ', parked' : ''}${gate})` : `${m.row} waits for your merge (${pr})`;
}
// Every open pull request that waits for the PM, a row's or one started beside the page: the one
// list the Board and the progress update both print. One whose session's word nobody has is the PM's,
// and nothing says it is ready for them. `gated`: what a release or a date holds, and no word, review
// or look of anybody's, so it is named after what they can answer now.
const prOf = (v: Verdict) => (v.state.kind === 'open' || v.state.kind === 'parked' ? v.state.pr : undefined);
const goingPr = (v: Verdict, moves: PrMove[] = []) => moves.some((m) => m.going && m.pr === prOf(v));
export function movesForPm(plan: Plan, moves: PrMove[] = []): { now: string[]; gated: string[] } {
  const told = moves.filter((m) => !m.going);
  const out: { now: string[]; gated: string[] } = { now: [], gated: [] };
  const put = (line: string, v?: Verdict) => {
    const gates = gatesOf(v);
    const only = gates.length > 0 && gates.every((g) => line.includes(g)) && !v?.applies?.length && !/\b(?:you|your|PM|review(?:er)?|cold[- ]read|device|phone)\b/i.test(gates.join(' '));
    out[only ? 'gated' : 'now'].push(line);
  };
  for (const v of plan.verdicts) {
    const pr = prOf(v);
    if (!pr || goingPr(v, moves) || told.some((m) => m.pr === pr)) continue;
    put(`PR-${v.row} (#${pr}${v.state.kind === 'parked' ? ', parked' : ''}${v.applies?.length ? `, adds migration ${v.applies.join(', ')}` : ''}${gatesOf(v).map((f) => `, ${f}`).join('')})`, v);
  }
  for (const m of told) {
    const v = plan.verdicts.find((x) => prOf(x) === m.pr);
    put(moveLine(m, v), v);
  }
  return out;
}

// A merge that does not say who approved it (CUL-3230's `Merged by:` line, for the commit that merged).
// Eight of Record's 121 had none, and nothing noticed. The session that merged writes it, and can skip
// it; this is the one look after. `unread`: its description or its head is not in the facts.
export type MergedFact = { number: number; body?: string | null; head?: string };
export function unrecorded(merged: MergedFact[]): { none: number[]; unread: number[] } {
  const read = merged.filter((m) => m.body !== undefined && !!m.head);
  return { none: read.filter((m) => !whoMerged(m.body, m.head)).map((m) => m.number), unread: merged.filter((m) => !read.includes(m)).map((m) => m.number) };
}

function startOf(r: RowId, go?: BoardGo): string {
  if (go?.starts ? go.starts.now.includes(r) : !go?.paused && !go?.stopped) return 'starts by itself';
  if (go?.starts?.night.includes(r)) return 'starts in the morning';
  return go?.paused ? 'ready, and paused' : 'ready, and held';
}

function heads(plan: Plan, go?: BoardGo) {
  const live = plan.verdicts.filter((v) => v.row && v.state.kind !== 'merged');
  const running = live.flatMap((v) => (goingPr(v, go?.moves) ? [`PR-${v.row} (#${prOf(v)}, in review)`] : v.state.kind === 'running' && !v.state.onYou ? [`PR-${v.row} (${v.issue}, since ${md(v.state.since)})`] : []));
  const waiting = live.flatMap((v) => {
    const s = v.state;
    // A frozen one is named by the stop it causes, above.
    return s.kind === 'running' && s.onYou && !go?.stopped?.includes(`PR-${v.row} — `) ? [`PR-${v.row} (an answer in its session, since ${md(s.since)})`] : [];
  });
  const { now, gated } = movesForPm(plan, go?.moves);
  waiting.push(...now, ...plan.doubled.map((d) => `PR-${d.row} (two sessions build it, close one: ${d.sessions.join(', ')})`), ...gated);
  const orClosed = (r: RowId, says: string) => {
    const closed = plan.verdicts.find((v) => v.row === r)?.closed;
    return `PR-${r} (${closed ? `dispatch settles this first: ${closed}` : says})`;
  };
  const ready = [
    ...plan.launch.map((r) => `PR-${r} (${startOf(r, go)})`),
    ...plan.proposal.map((r) => orClosed(r, go?.offered && plan.recommended.includes(r) && !undone(plan, r) ? 'ready' : 'proposed')), // "ready" is said only of a row the offer starts
    ...plan.overCap.map((r) => orClosed(r, 'over the cap')),
    ...plan.goHeld.filter((h) => h.by === 'dispatch').map((h) => `PR-${h.row} (dispatch settles this first: ${cell(h.why).split('; ')[0]})`),
    ...plan.goHeld.filter((h) => h.by === 'out').map((h) => `PR-${h.row} (${h.why}, ${typed(h.row)} starts it)`),
  ];
  // Every other row that has not started, with what it waits for: one held by anything but a
  // merge was on no line the PM reads.
  const then = [...new Set(live
    .filter((v) => !v.ready && v.state.kind === 'none' && v.reasons.length)
    .map((v) => {
      const after = v.reasons.map((x) => /^after (PR-\S+), not merged/.exec(x)?.[1]);
      if (after.every(Boolean)) return `PR-${v.row} after ${after.join(', ')}`;
      return `PR-${v.row} waits on ${shortReasons(v.reasons).join(', ')}${plan.settle.some((x) => x.row === v.row) ? ' (dispatch puts this right first)' : ''}`;
    }))];
  const top = plan.pmHolds.slice(0, 3).map((h) => `${cell(h.text)} (frees ${h.freesOutright.length})`);
  const forYou = plan.pmHolds.length > 3 ? [...top, `and ${plan.pmHolds.length - 3} more`] : top;
  return { running, needs: [...asksFor(plan, go), ...waiting], ready, then, forYou };
}

// Every merged PR on a critical path carries ✓, every unmerged one carries none.
export function markPath(text: string, merged: (row: RowId) => boolean): string {
  return cell(text)
    .replace(/(\bPR-(\d{2}[a-z]?))(?: ✓)?/g, (_m, tok: string, id: string) => (merged(normRow(id)) ? `${tok} ✓` : tok))
    .replace(/\.\s*Shipped [^.]*\.?$/, '');
}

export function renderBoard(input: BoardInput): string {
  const { plan, now, shape } = input;
  const h = heads(plan, input.go);
  const unblock = input.unblock?.length ? input.unblock.map(cell).join('; ') : 'nothing';
  const forYou = h.forYou.length ? `${h.forYou.join('; ')}${input.index ? ` → ${input.index}` : ''}` : 'nothing';
  const stamp = `_Generated by /dispatch at ${now}, replaced whole every run. Write guidance in the build notes, never here._`;
  if (shape === 'digest') {
    const waves = waveLines(plan).map((w) => (w.done === w.of ? `${cell(w.wave) || 'all rows'} ✓` : `${cell(w.wave) || 'all rows'}: ${w.done} of ${w.of}`));
    return [
      '## Board',
      '',
      stamp,
      '',
      `* **Needs you:** ${list(h.needs)}`,
      `* **Running:** ${list(h.running)}`,
      `* **Next:** ${list([...h.ready, ...h.then])}`,
      `* **Unblock:** ${unblock}`,
      `* **For you:** ${forYou}`,
      `* **Waves done:** ${waves.join('; ')}`,
      '',
    ].join('\n');
  }
  const merged = (r: RowId) => plan.verdicts.find((v) => v.row === r || v.row.split(' + ').includes(r))?.state.kind === 'merged';
  const lines = ['## Board', '', stamp, ''];
  lines.push(`* **Running:** ${list(h.running)}`);
  lines.push(`* **Waiting on you:** ${list(h.needs)}`);
  lines.push(`* **Ready:** ${list(h.ready)}`);
  lines.push(`* **Then:** ${list(h.then)}`);
  lines.push(`* **Unblock:** ${unblock}`);
  lines.push(`* **For you:** ${forYou}`);
  lines.push('', '| PR | Issue | State |', '| -- | -- | -- |');
  let wave: string | undefined;
  const waves = waveLines(plan);
  for (const r of plan.page.rows) {
    if (r.wave !== wave) {
      wave = r.wave;
      const w = waves.find((x) => x.wave === wave);
      if (w) lines.push(`| **${cell(wave) || 'all rows'}** | | ${w.done === w.of ? '✓ shipped' : `in progress: ${w.done} of ${w.of} merged`} |`);
    }
    const v = plan.verdicts.find((x) => x.row === r.id && x.issue === r.issues[0] && x.what === r.what);
    const issue = r.issues.length ? r.issues.join(' + ') : '—';
    if (!r.id) {
      // Only the grammar's own non-row cells are printed; anything else (`?`, an unreadable
      // cell) is `—`, so the Board the renderer writes always parses.
      lines.push(`| ${/^(PM|parked)$/.test(r.cell) ? r.cell : '—'} | ${cell(issue)} | not a row |`);
      continue;
    }
    lines.push(`| ${cell(r.id)} | ${cell(issue)} | ${v ? cell(stateCell(v)) : 'unread'} |`);
  }
  lines.push('');
  if (plan.page.pathLines.length)
    lines.push(`**Critical paths:** ${plan.page.pathLines.map((p) => `${cell(p.label.replace(/^Critical path\s*/, '').replace(/^\((.*)\)$/, '$1')) || 'main'}: ${markPath(p.text, merged)}`).join(' · ')}`, '');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------
// Validation on write (scope item 3): a Board that does not parse is never written.

export type BoardFacts = { now: string; merged: Set<RowId>; rows: Set<RowId> };

export function validateBoard(text: string, facts: BoardFacts): string[] {
  const errors: string[] = [];
  const lines = text.split('\n');
  if (lines[0] !== '## Board') errors.push('the first line is not "## Board"');
  const stamp = /^_Generated by \/dispatch at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z), replaced whole every run\./.exec(lines.find((l) => l.startsWith('_Generated')) ?? '');
  if (!stamp) errors.push('no generated stamp with a UTC time');
  else if (new Date(stamp[1]).getTime() > new Date(facts.now).getTime() + 60_000) errors.push(`the stamp ${stamp[1]} is ahead of the clock (${facts.now})`);
  if (/<\/?(issue|pull-request)\b/.test(text)) errors.push('a link tag (or a fragment of one) is in the Board');
  const digest = lines.some((l) => l.startsWith('* **Needs you:**'));
  const want = digest
    ? ['Needs you', 'Running', 'Next', 'Unblock', 'For you', 'Waves done']
    : ['Running', 'Waiting on you', 'Ready', 'Then', 'Unblock', 'For you'];
  const got = lines.filter((l) => /^\* \*\*[^*]+:\*\*/.test(l)).map((l) => /^\* \*\*([^*]+):\*\*/.exec(l)![1]);
  if (got.join('|') !== want.join('|')) errors.push(`the bullets are [${got.join(', ')}], not [${want.join(', ')}]`);
  for (const l of lines.filter((x) => x.startsWith('|'))) {
    const cells = l.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 3 || !l.endsWith('|')) {
      errors.push(`a malformed table line: "${l}"`);
      continue;
    }
    if (cells[0] === 'PR' || /^-+$/.test(cells[0]) || /^\*\*.*\*\*$/.test(cells[0])) continue;
    if (!/^\d{2}[a-z]?( \+ \d{2}[a-z]?)?$|^(—|PM|parked)$/.test(cells[0])) errors.push(`a row cell that is not a row id: "${cells[0]}"`);
    if (cells[1] !== '—' && !/^CUL-\d+( \+ CUL-\d+)*$/.test(cells[1])) errors.push(`an issue cell that is not plain ids: "${cells[1]}"`);
    const w = /^waiting on PR-(\d{2}[a-z]?)\b/.exec(cells[2]);
    if (w && facts.merged.has(normRow(w[1]))) errors.push(`row ${cells[0]} is "waiting on" PR-${w[1]}, which has merged`);
    if (/^✓/.test(cells[2]) && !/^✓ #\d+$/.test(cells[2])) errors.push(`row ${cells[0]}'s ✓ carries no PR number: "${cells[2]}"`);
  }
  const cp = lines.find((l) => l.startsWith('**Critical paths:**'));
  if (cp)
    for (const m of cp.matchAll(/\bPR-(\d{2}[a-z]?)( ✓)?/g)) {
      const id = normRow(m[1]);
      if (facts.merged.has(id) && !m[2]) errors.push(`PR-${m[1]} has merged and carries no ✓ on the critical path`);
      if (!facts.merged.has(id) && m[2] && facts.rows.has(id)) errors.push(`PR-${m[1]} carries a ✓ and has not merged`);
    }
  return errors;
}
