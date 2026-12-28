// The kickoff (CUL-2888, rebuilt for CUL-3367 R6): everything a project needs from the PM on
// one page, ending in the one thing to type. `plan` prints it for a project that has no go.
//
// WHY. The November kickoff had its own command, refused a go while any ruling was open, and
// confirmed rows that then waited for a second word, `auto <rows>`. No dispatcher ever ran it.
// This one needs no command and refuses nothing: an open question holds its own rows, a row
// that is not written well enough is dispatch's to finish, and the go covers both, so neither
// needs a second word when it clears. What else dispatch must put right (plan.ts, `settle`) is
// printed above it. The page is where an answer is kept: dispatch marks the
// question ` ✓` in After, and it leaves this list and frees its rows in the same read.
//
// Pure: the plan comes in; text comes out.
//
// STATED BLIND SPOTS (C-38):
//   - A ` ✓` in After is whoever wrote it. The script cannot tell one the PM's typed answer
//     produced from one a session added; dispatch.md has the dispatcher write it only from the
//     PM's reply, beside a comment holding their words.
//   - A design surface is a row the kept list calls taste. Its round counts as ratified only
//     when the note names one after the word `ratified` (`Ratified round: R-3`); the script
//     cannot check that the PM ratified it (kept.ts's same blind spot). A row with none is
//     named as one that may come back with a design question, and its session decides.

import { shortReasons } from './board.ts';
import { offerBlock, projectKey, type OfferInput, type ProjectRef } from './offer.ts';
import { asksOf, questionIn, type Plan, type Verdict } from './plan.ts';
import { normRow, type PageRow, type RowId } from './page.ts';
import { waveSize } from './wave.ts';
import { noteGaps, type Unready } from './ready.ts';

// What only the PM can settle before a row starts: a question, an action of theirs, or something
// no record shows ("two weeks of the PM's use"). `text` is the page's own words, less a
// "ruled" that says what has not happened yet.
export type Ask = { key: string; text: string; rows: RowId[] };
export type MigrationStep = { row: RowId; issue?: string; applies: string[] };

// Everything in it is about the rows the go would start: a row under way, one off the path and
// one the PM took out need nothing said here.
export type Kickoff = {
  alias: string;
  rows: RowId[]; // page order
  asks: Ask[];
  migrations: MigrationStep[];
  unready: Unready[];
  offer: OfferInput;
  forecast: { rows: number; inputs: number; perRow: Record<RowId, number> };
};

const RATIFIED = /\bratified\b[^.]*?\b(R-\d+|round\s*\d+)\b/i;
const MIGRATION_FILE = /supabase\/migrations\/(\d+[a-z]?)_/g;
const appliesOf = (r: PageRow) => {
  const files = [...new Set([...`${r.what} ${r.note}`.matchAll(MIGRATION_FILE)].map((m) => m[1]))];
  return files.length ? files.map((n) => `"apply ${n}"`) : ['"apply" and its number'];
};

// What a row that starts under the go will still bring the PM, in their words. A mode that is
// only a guess says nothing yet: it is a gap in the note, and dispatch settles it first.
export function comesBackFor(row: PageRow, v: Verdict): string[] {
  const g = v.gate;
  const out: string[] = [];
  if (g.migration) out.push(`A database change (your go on its plan, then ${appliesOf(row).join(', ')})`);
  for (const w of g.planGated) if (w !== 'migration') out.push(`Your go on its plan (${w.replace(/^fork: /, 'its question: ')})`);
  if (g.mode === 'DISCOVERY' && !g.modeGuessed) out.push(/\bmock|\bdesign\b|\bframes?\b/i.test(row.what) ? 'A design to react to' : 'Something to read and rule on');
  if (g.mode === 'BUILD' && g.keptReasons.some((r) => r.startsWith('taste:')) && !RATIFIED.test(row.note)) out.push('A design question, if its plan has one');
  if (row.mergeGate && !(g.migration && /\bapply\b/.test(row.mergeGate))) out.push(`Its merge waits (${row.mergeGate.replace(/[<>`*]/g, '')})`);
  return out;
}

const ROLLED_BACK = /^#\d+ was rolled back/;
const ANSWER = /^your answer to /;

export function kickoff(plan: Plan, project: ProjectRef, opts: { started?: boolean; productionLib?: string[]; out?: Iterable<RowId> } = {}): Kickoff {
  const verdictOf = (id: RowId) => plan.verdicts.find((v) => v.row === id)!;
  const live = plan.page.rows.filter((r) => r.id && verdictOf(r.id).state.kind !== 'merged');
  // The offer lists every row on the path that has not started: one that waits on a ruling or
  // on dispatch is held, not left off, so clearing it needs no second word. One whose issue is closed
  // before it merged is on it too: whether it is over is for dispatch to find, and one that is
  // not starts like the rest. Two kinds are named beside it instead: one the PM took out and one
  // whose merge was undone, since only a typed `go <row>` starts them.
  const open = live.filter((r) => verdictOf(r.id).onPath && verdictOf(r.id).state.kind === 'none');
  const out = new Set(opts.out);
  const left = open.filter((r) => out.has(r.id));
  const undone = open.filter((r) => !out.has(r.id)).flatMap((r) => verdictOf(r.id).flags.filter((f) => ROLLED_BACK.test(f)).slice(0, 1).map((why) => ({ row: r.id, why })));
  const beside = open.filter((r) => !left.includes(r) && !undone.some((u) => u.row === r.id));
  const finished = beside.flatMap((r) => (verdictOf(r.id).closed ? [{ row: r.id, why: verdictOf(r.id).closed! }] : []));
  const rows = finished.length < beside.length ? beside : []; // a list of closed rows alone asks for nothing
  const toStart = rows.filter((r) => !finished.some((x) => x.row === r.id));
  const mending = new Set(plan.settle.map((x) => x.row));

  const here = new Set(plan.page.rows.flatMap((r) => r.issues));
  const gather = (of: (row: PageRow) => { key: string; text: string }[]): Ask[] => {
    const all = new Map<string, Ask>();
    for (const row of toStart)
      for (const { key, text } of of(row)) {
        const a = all.get(key) ?? { key, text, rows: [] };
        all.set(key, { ...a, rows: [...new Set([...a.rows, row.id])] });
      }
    return [...all.values()];
  };
  const asks = gather((row) => {
    const v = verdictOf(row.id);
    return [
      ...v.holds.filter((h) => h.kind === 'ruling' || h.kind === 'pm' || h.kind === 'waits').map((h) => ({ key: h.key, text: h.kind === 'waits' ? h.key : questionIn(h.text.replace(ANSWER, '')) })),
      ...v.onPm.map((i) => ({ key: i, text: `your answer on ${i}` })),
    ];
  });
  // What is neither the PM's nor on this page: an issue of another project, a release. A question
  // they have answered is dispatch's to tick.
  const outside = gather((row) => verdictOf(row.id).holds.filter((h) => h.kind === 'release' || h.kind === 'ga' || (h.kind === 'work' && !here.has(h.key) && !ANSWER.test(h.text))));

  // In the page's own order. By rank, Record listed PR-14 before the PR-01 it follows.
  const migrations: MigrationStep[] = toStart
    .filter((r) => verdictOf(r.id).gate.migration)
    .map((r) => ({ row: r.id, issue: verdictOf(r.id).issue, applies: appliesOf(r) }));
  const unready: Unready[] = toStart
    .map((r) => ({ row: r.id, why: [...(r.issues.length ? [] : ['it names no issue']), ...noteGaps(r, verdictOf(r.id).gate)] }))
    .filter((u) => u.why.length);

  const offered = new Set(rows.map((r) => r.id));
  // A row that waits for one the go does not start would sit with nobody told why.
  const partsOf = (id: RowId) => id.split(' + ');
  const direct = toStart.flatMap((r) => {
    const chained = plan.page.order.flatMap((o) => {
      const at = o.kind === 'chain' ? o.rows.findIndex((x) => partsOf(r.id).includes(x)) : -1;
      return at > 0 ? (o as { rows: RowId[] }).rows.slice(0, at) : [];
    });
    const before = [...new Set([...r.after.flatMap((a) => (a.kind === 'pr' ? [a.row] : [])), ...chained])];
    const named = verdictOf(r.id).holds.filter((h) => h.kind === 'work').map((h) => h.key); // a row may be named by its issue
    const on = live.filter((x) => !offered.has(x.id) && (partsOf(x.id).some((part) => before.includes(part)) || x.issues.some((i) => named.includes(i))));
    return on.map((x) => ({ row: r.id, on: x.id }));
  });
  // And one off the path that waits for another off it, when a row the go starts waits for the first.
  const reached = new Set(toStart.map((r) => r.id));
  for (let size = -1; size !== reached.size; ) {
    size = reached.size;
    for (const n of plan.needed) if (n.by.some((r) => reached.has(r))) reached.add(n.row);
  }
  const through = plan.needed.flatMap((n) => n.by.filter((r) => reached.has(r)).map((row) => ({ row, on: n.row })));
  const behind = [...new Map([...direct, ...through].map((b) => [`${b.row} ${b.on}`, b])).values()]
    .filter((b) => verdictOf(b.on).state.kind === 'none')
    .map((b) => {
      const { reasons, closed } = verdictOf(b.on);
      if (closed) return { ...b, closed }; // no word starts it
      const after = reasons.map((x) => /^after (PR-\S+), not merged$/.exec(x)?.[1]);
      const once = !reasons.length ? undefined : after.every(Boolean) ? `${after.join(' and ')} ${after.length === 1 ? 'has' : 'have'} merged` : 'what it waits for is over';
      return { ...b, ...(once ? { once } : {}) };
    });
  const back = gather((r) => comesBackFor(r, verdictOf(r.id)).map((what) => ({ key: what, text: what })));
  const said = (xs: Ask[]) => xs.map((a) => ({ what: a.text, rows: a.rows }));
  const path = plan.verdicts.filter((v) => v.row && v.onPath && !out.has(v.row)).length;
  const passed = plan.page.forecast && path > plan.page.forecast ? { said: plan.page.forecast, now: path } : undefined;
  const offer: OfferInput = {
    project,
    rows: rows.map((r) => ({ row: r.id, what: r.what })),
    comesBack: said(back),
    waitsOn: said(asks),
    outside: said(outside),
    notYet: [...new Set(toStart.filter((r) => mending.has(r.id) || unready.some((u) => u.row === r.id)).map((r) => r.id))],
    rules: plan.page.order.filter((o) => o.kind === 'unread').length + (plan.page.doneMeansUnread ? 1 : 0),
    behind,
    again: rows.map((r) => r.id).filter((r) => verdictOf(r).before),
    partly: toStart.flatMap((r) => (verdictOf(r.id).partly ? [{ row: r.id, by: verdictOf(r.id).partly! }] : [])),
    undone,
    leftOut: left.map((r) => r.id),
    finished,
    ...(plan.core.rows.length ? { wave: waveSize(plan.core.rows.length) } : {}),
    ...(passed ? { forecast: passed } : {}),
    // The 30 question limit speaks here and nowhere else (R6): the PM reads it beside the offer,
    // and their `go project` is the answer to it. It holds no row.
    ...(plan.queue?.over && !opts.started ? { queueOver: `Your queue holds ${plan.queue.actionable} questions, past its limit of ${plan.queue.cap}, so answering some first is the better order. "go project" still starts it.` } : {}),
  };

  const perRow: Record<RowId, number> = {};
  for (const row of rows) perRow[row.id] = toStart.includes(row) ? asksOf(row, verdictOf(row.id).gate, { covered: true, rulings: 0, productionLib: opts.productionLib }).n : 0;
  // `go project` itself, each thing to settle first, then what every row asks on its own.
  const inputs = 1 + asks.length + Object.values(perRow).reduce((a, b) => a + b, 0);
  return { alias: plan.alias, rows: rows.map((r) => r.id), asks, migrations, unready, offer, forecast: { rows: rows.length, inputs, perRow } };
}

// Why there is nothing to offer, or undefined when there is. `open`: what nobody has read or
// settled yet. The list is the one thing the PM answers, so it goes out only when it is right.
export function whyNoOffer(k: Kickoff, plan: Plan, open: string[] = []): string | undefined {
  if (open.length) return 'what is not read or not settled above comes first. Then run plan again';
  if (!plan.page.doneMeans) return 'the page has no Done means (rows): line, so nothing says which rows the project is (Unblock kind g)';
  if (!projectKey(k.offer.project.url)) return 'the facts carry no `project.url` (get_project returns it), so a go could not be tied to this project';
  if (k.offer.rows.length) return undefined;
  const { finished = [] } = k.offer;
  if (finished.length) return `what is left on the Done means path is closed (${finished.map((x) => `PR-${x.row}: ${x.why}`).join(', ')}), so put ${finished.length === 1 ? 'its line' : 'those lines'} on the page right first`;
  const alone = [...(k.offer.leftOut ?? []), ...(k.offer.undone ?? []).map((u) => u.row)];
  return alone.length
    ? `every row left on the Done means path needs its own word (${alone.map((r) => `"go ${r.split(' + ')[0]}"`).join(', ')}): the PM took it out, or its merge was undone`
    : plan.page.doneMeansUnread
      ? `the page's Done means (rows): line names no row waiting to start, and part of it was not read ("${plan.page.doneMeansUnread}"): rewrite it as row numbers alone`
      : 'no row on the Done means path is waiting to start';
}

export function renderKickoff(k: Kickoff, plan: Plan, open: string[] = []): string {
  const out: string[] = [];
  const say = (s = '') => out.push(s);
  const none = whyNoOffer(k, plan, open);
  if (k.asks.length) {
    say('Waiting on the PM before their rows can start (write each question as a decision brief, from its issue):');
    for (const a of k.asks) say(` ${a.text} · holds ${a.rows.map((r) => `PR-${r}`).join(', ')}`);
  }
  if (k.migrations.length) say(`Database changes, in order: ${k.migrations.map((m) => `PR-${m.row} (${m.applies.join(', ')})`).join(' · ')}`);
  if (k.unready.length) {
    say('To finish on the page, each from its own issue, before its row can start (yours, never a question for the PM):');
    for (const u of k.unready) say(` PR-${u.row} — ${u.why.join('; ')}`);
  }
  // A claim, a file, a turn, a limit: what no list here says, so that no row waits unnamed.
  const told = new Set([...k.asks, ...(k.offer.outside ?? [])].flatMap((a) => a.rows).concat(k.offer.notYet, [...(k.offer.behind ?? []), ...(k.offer.finished ?? [])].map((b) => b.row)));
  const also = plan.verdicts.filter((v) => k.rows.includes(v.row) && !told.has(v.row)).flatMap((v) => {
    const why = shortReasons(v.reasons.filter((x) => !/^after PR-/.test(x)));
    return why.length ? [`PR-${v.row} waits on ${why.join(', ')}`] : [];
  });
  if (also.length) say(`Also held for now: ${also.join(' · ')}`);
  const grew = k.offer.forecast ? ` · the page's own Forecast says ${k.offer.forecast.said}, and its path holds ${k.offer.forecast.now}` : '';
  if (k.rows.length) say(`Forecast: ${k.forecast.rows} row${k.forecast.rows === 1 ? '' : 's'}${grew} · ${k.forecast.inputs} typed input${k.forecast.inputs === 1 ? '' : 's'} (go project, ${k.asks.length} to settle first, then ${k.rows.map((r) => `PR-${r} ${k.forecast.perRow[r]}`).join(' · ')})`);
  if (none) say(`No offer: ${none}.`);
  else {
    say('The offer. Print it whole and unchanged as the last thing in your message, with nothing after it:');
    say('--- offer ---');
    for (const l of offerBlock(k.offer)) say(l);
    say('--- end offer ---');
  }
  return out.join('\n');
}

// ---- the readout at the end of a run (build note item 4) -------------------------------

export type RunInput = { at: string; text: string; row?: RowId }; // a typed PM input; no row = the run's own
export type RunFacts = {
  inputs: RunInput[];
  rollbacks?: { row: RowId; pr: number }[];
  parked?: { row: RowId; text: string }[];
  stops?: { row: RowId; reason: string }[];
};

export function readout(plan: Plan, run: RunFacts): string {
  const merged = plan.verdicts.filter((v) => v.row && v.state.kind === 'merged').map((v) => v.row);
  const asked = new Set(run.inputs.filter((i) => i.row).map((i) => normRow(i.row!)));
  const quiet = merged.filter((r) => !asked.has(r));
  const per = new Map<string, number>();
  for (const i of run.inputs) per.set(i.row ? `PR-${normRow(i.row)}` : 'the run', (per.get(i.row ? `PR-${normRow(i.row)}` : 'the run') ?? 0) + 1);
  const list = <T>(xs: T[] | undefined, f: (x: T) => string) => (xs?.length ? xs.map(f).join('; ') : 'none');
  return [
    `Readout · ${plan.alias}`,
    `Merged with no input: ${quiet.length ? quiet.map((r) => `PR-${r}`).join(', ') : 'none'} (${quiet.length} of ${merged.length} merged)`,
    `Typed inputs: ${run.inputs.length} in total${per.size ? ` · ${[...per].map(([k, n]) => `${k} ${n}`).join(' · ')}` : ''}`,
    `Rollbacks: ${list(run.rollbacks, (r) => `PR-${r.row} (#${r.pr})`)}`,
    `Parked decisions: ${list(run.parked, (p) => `PR-${p.row}: ${p.text}`)}`,
    `What stopped: ${list(run.stops, (s) => `PR-${s.row}: ${s.reason}`)}`,
  ].join('\n');
}
