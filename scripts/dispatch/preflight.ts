// The kickoff (CUL-2888, rebuilt for CUL-3367 R6): everything a project needs from the PM on
// one page, ending in the one thing to type. `plan` prints it for a project that has no go.
//
// WHY. The November kickoff had its own command, refused a go while any ruling was open, and
// confirmed rows that then waited for a second word, `auto <rows>`. No dispatcher ever ran it.
// This one needs no command and refuses nothing: an open question holds its own rows, a row
// that is not written well enough is dispatch's to finish, and the go covers both, so neither
// needs a second word when it clears.
//
// Pure: the plan plus `ruled` (an After ruling's key → the PM's words, read from the
// `**Ruled before kickoff**` comment on the row's issue) come in; text comes out.
//
// STATED BLIND SPOTS (C-38):
//   - `ruled` is what the dispatcher read from those comments. The script cannot tell one the
//     PM's typed ruling produced from one any session on the account posted; dispatch.md has
//     the dispatcher write them only from the PM's reply.
//   - A design surface is a row the kept list calls taste. Its round counts as ratified only
//     when the note names one after the word `ratified` (`Ratified round: R-3`); the script
//     cannot check that the PM ratified it (kept.ts's same blind spot). A row with none is
//     named as one that may come back with a design question, and its session decides.

import { offerBlock, projectKey, type OfferInput, type ProjectRef } from './go.ts';
import { asksOf, type Plan, type Verdict } from './plan.ts';
import { normRow, type PageRow, type RowId } from './page.ts';
import { noteGaps, type Unready } from './ready.ts';

export type Ruling = {
  key: string; // the hold's key for an After ruling
  row: RowId;
  issue?: string;
  text: string; // what it waits on, in the page's words
  brief: string[]; // the decision brief, ~4 lines
  ruled?: string; // the PM's ruling, when given
};
export type MigrationStep = { row: RowId; issue?: string; applies: string[] };

export type Kickoff = {
  alias: string;
  rows: RowId[]; // unmerged rows, page order
  rulings: Ruling[];
  open: Ruling[]; // rulings not yet ruled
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

export function kickoff(plan: Plan, project: ProjectRef, opts: { ruled?: Record<string, string>; started?: boolean; productionLib?: string[] } = {}): Kickoff {
  const ruled = opts.ruled ?? {};
  const verdictOf = (id: RowId) => plan.verdicts.find((v) => v.row === id)!;
  const live = plan.page.rows.filter((r) => r.id && verdictOf(r.id).state.kind !== 'merged');
  // The offer lists every row on the path that has not started: one that waits on a ruling or
  // on dispatch is held, not left off, so clearing it needs no second word.
  const rows = live.filter((r) => verdictOf(r.id).onPath && verdictOf(r.id).state.kind === 'none');

  const rulings: Ruling[] = [];
  const held = new Map<string, RowId[]>();
  for (const row of live) {
    const v = verdictOf(row.id);
    // An After item that waits on a ruling or a PM action is a ruling the run would meet.
    // (`CUL-NNN merged` is a dependency, not a ruling: its hold is kind pm too, so the After
    // item's own kind decides.)
    const asks = new Set(row.after.filter((a) => a.kind === 'ruling' || a.kind === 'pm').map((a) => (a as { key: string }).key));
    for (const h of v.holds.filter((x) => x.kind === 'waits' || ((x.kind === 'ruling' || x.kind === 'pm') && asks.has(x.key)))) {
      held.set(h.key, [...new Set([...(held.get(h.key) ?? []), row.id])]);
      if (rulings.some((r) => r.key === h.key)) continue;
      rulings.push({
        key: h.key,
        row: row.id,
        issue: v.issue,
        text: h.text,
        brief: [`Deciding: ${h.text} (holds PR-${row.id}).`, 'Options: (a) rule it now (recommended: its rows then start in order); (b) leave it, and only those rows wait.', 'Consequence: nothing else waits for it.'],
        ...(ruled[h.key] ? { ruled: ruled[h.key] } : {}),
      });
    }
  }
  const open = rulings.filter((r) => !r.ruled);

  const migrations: MigrationStep[] = live
    .filter((r) => verdictOf(r.id).gate.migration)
    .sort((a, b) => verdictOf(a.id).rank - verdictOf(b.id).rank || live.indexOf(a) - live.indexOf(b))
    .map((r) => ({ row: r.id, issue: verdictOf(r.id).issue, applies: appliesOf(r) }));
  const unready: Unready[] = live.map((r) => ({ row: r.id, why: noteGaps(r, verdictOf(r.id).gate) })).filter((u) => u.why.length);

  const offered = new Set(rows.map((r) => r.id));
  const back = new Map<string, RowId[]>();
  for (const r of rows) for (const what of comesBackFor(r, verdictOf(r.id))) back.set(what, [...(back.get(what) ?? []), r.id]);
  const offer: OfferInput = {
    project,
    rows: rows.map((r) => ({ row: r.id, what: r.what })),
    comesBack: [...back].map(([what, on]) => ({ what, rows: on })),
    waitsOn: open.flatMap((r) => {
      const on = (held.get(r.key) ?? []).filter((x) => offered.has(x));
      return on.length ? [`${r.text} (${on.map((x) => `PR-${x}`).join(', ')})`] : [];
    }),
    notYet: unready.map((u) => u.row).filter((r) => offered.has(r)),
    // The 30 question limit speaks here and nowhere else (R6): the PM reads it beside the offer,
    // and their `go project` is the answer to it. It holds no row.
    ...(plan.queue?.over && !opts.started ? { queueOver: `Your queue holds ${plan.queue.actionable} questions, past its limit of ${plan.queue.cap}, so answering some first is the better order. "go project" still starts it.` } : {}),
  };

  const perRow: Record<RowId, number> = {};
  for (const row of live) perRow[row.id] = asksOf(row, verdictOf(row.id).gate, { covered: offered.has(row.id), rulings: 0, productionLib: opts.productionLib }).n;
  // `go project` itself, each open ruling, then what every row asks on its own.
  const inputs = 1 + open.length + Object.values(perRow).reduce((a, b) => a + b, 0);
  return { alias: plan.alias, rows: live.map((r) => r.id), rulings, open, migrations, unready, offer, forecast: { rows: live.length, inputs, perRow } };
}

// Why there is nothing to offer, or undefined when there is.
export function whyNoOffer(k: Kickoff, plan: Plan): string | undefined {
  if (!plan.page.doneMeans) return 'the page has no Done means (rows): line, so nothing says which rows the project is (Unblock kind g)';
  if (!k.offer.rows.length) return 'no row on the Done means path is waiting to start';
  if (!projectKey(k.offer.project.url)) return 'the facts carry no `project.url` (get_project returns it), so a go could not be tied to this project';
  return undefined;
}

export function renderKickoff(k: Kickoff, plan: Plan): string {
  const out: string[] = [];
  const say = (s = '') => out.push(s);
  const none = whyNoOffer(k, plan);
  if (k.rulings.length) {
    say(`Questions this project needs: ${k.open.length} open of ${k.rulings.length}`);
    for (const r of k.rulings) {
      say(` ${r.key}${r.ruled ? ` ✓ ruled: ${r.ruled}` : ''}`);
      if (!r.ruled) for (const l of r.brief) say(`    ${l}`);
    }
  }
  if (k.migrations.length) say(`Database changes, in order: ${k.migrations.map((m) => `PR-${m.row} (${m.applies.join(', ')})`).join(' · ')}`);
  if (k.unready.length) {
    say('Notes to finish, each from its own issue, before its row can start (yours, never a question for the PM):');
    for (const u of k.unready) say(` PR-${u.row} — ${u.why.join('; ')}`);
  }
  say(`Forecast: ${k.forecast.rows} rows · ${k.forecast.inputs} typed inputs (go project, ${k.open.length} open question${k.open.length === 1 ? '' : 's'}, then ${k.rows.map((r) => `PR-${r} ${k.forecast.perRow[r]}`).join(' · ')})`);
  if (none) say(`No offer: ${none}.`);
  else {
    say('The offer. Print it whole and unchanged as the last thing in your message, with a "Go project" button:');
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
