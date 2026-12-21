// /dispatch's deterministic half, run by the dispatcher (CUL-1615). The I/O shell: it
// reads ONE facts file the dispatcher wrote from its tool reads (Linear, GitHub, the
// sessions, the routines, `date -u`), runs the pure modules beside it, and prints. It
// makes no network call and writes nothing, so every run is a zero-write dry run; the
// dispatcher does the writes dispatch.md lists, with the text this prints.
//
//   node --experimental-strip-types scripts/dispatch/cli.ts plan <facts.json> [--board digest|table] [--for-pr [CUL-NNN …]]
//   node --experimental-strip-types scripts/dispatch/cli.ts check-update <update.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts check-board <board.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts progress <facts.json> [--for-pr [CUL-NNN …]] [--email <owner>]
//   node --experimental-strip-types scripts/dispatch/cli.ts preflight|go-project|readout <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts fresh <facts.json> --event merge:<n>|reconcile
//   node --experimental-strip-types scripts/dispatch/cli.ts claim <comments.json> <CUL-NNN> <claim comment id>
//
// facts.json: PlanInput (plan.ts) with each project's `description` given inline or as
// `descriptionFile` (a path), plus optional `updates` (the `**/dispatch run**` bodies,
// newest first) with `updatesSince` (the oldest one's time), `branches` (remote branch names), `triggers` (list_triggers), `unblock`
// (U lines), `index` (the ruling index id), `dispatcher` (this session's id), `teach`,
// `queued`, and for the stalled-child check (CUL-1623) `checkRuns` (PR number → its head's
// `get_check_runs` list), `headShas` (PR number → head sha), `wakes` (the children's
// `/dispatch wake` messages this session received) and `notes` (the `/dispatch note`s it sent).
// CUL-2903: `needsAction` (session → get_session's post_turn_summary.needs_action) and
// `titles` (session → its title): a child on a permission prompt goes under Needs you.
// `pmQueue` (every open `Waiting on PM` issue: id, labels, projectStarted; the D4 cap, CUL-2877).
// `contextTokens` (get_session's context_usage, required by plan and progress): at or past
// HANDOFF_TOKENS both print only the hand-off and exit 3 (D9, CUL-2869).
//
// The sort and the alarms (CUL-1872; dispatch.md § The sort, step 1): `findings` (every
// candidate step 1's three reads returned: `Candidate` in sort.ts, with the dispatcher's
// reading of the keys, migrations and live surfaces each one's code sits behind),
// `appConfig` (production `select key, value from app_config`, read-only through the
// production-read hook, as `{ key: value }`; `null` when the read failed; the keys read
// through the allowlist resolver come from the code, never the facts file, below),
// `goLives` (key → its go-live issue), `roots` (each issue with a `Forecast:` line: id,
// description and what its output sits behind), `rowOutputs` (a row's issue → the same),
// `lastRun`, and each issue's `createdAt` (the scope line, the follow-up alarm). The script decides every door; the
// dispatcher makes the writes it prints, with the reasons it prints.
//
// The findings cap and the class stop (CUL-2992, findingsCap.ts): per finding, `surface`
// (the write path, surface or screen it is one instance of; the project's closed findings are
// passed too, so the class count sees what was filed) and `classBrief` (a class-stop brief is
// posted on it); `classRulings` (surface → the time of the PM's newest `**Class ruled**`).
//
// Project go (CUL-2888): `ruled` (a ruling key, `PR-NN` or an After hold's key → the PM's
// words, from each `**Ruled before kickoff**` comment) feeds preflight and go-project;
// go-project exits 1 while any ruling is open. `run` (preflight.ts RunFacts) feeds readout.
//
// The stateless dispatcher (CUL-2881, dispatch.md § Fresh dispatcher): `fresh` prints the
// rows a merge or the reconcile run launches unattended and the closing lines, with
// `dispatcher` carried from the newest update (a fresh run never becomes the dispatcher);
// `claim` reads `{ now, comments }` (EVERY comment on the issue, raw from list_comments:
// id, body, createdAt) and exits 0 when this run's pre-claim is the earliest live one, 1 when
// it yields.
//
// `--for-pr [CUL-NNN …]` breaks every issue id but the ones listed, so the output can be
// pasted into a PR body without its merge closing them (status.ts, prSafe).

import * as fs from 'node:fs';

import { renderBoard, validateBoard, type BoardShape } from './board.ts';
import { autoEligible, planDispatch, type PlanInput, type ProjectInput } from './plan.ts';
import { normRow } from './page.ts';
import { claimWinner, claimsFromComments, freshDispatch, renderFresh, whyUnproven, type FreshEvent, type RawComment, type RawEvent } from './fresh.ts';
import { goProject, preflight, readout, renderPreflight, type RunFacts } from './preflight.ts';
import { cyclesFrom, holdsFromPlan, nextFromPlan, nextFromQueued, progressEmail, renderProgress, scopeFromIssues, scopeFromPlan, scopeLine, sinceOf, unitsFromIssues, unitsFromPlan, type ProjectIssue } from './progress.ts';
import { allowlistKeysFromCode } from './codeFacts.ts';
import { LIVE_HARM } from './sort.ts';
import { findingsLine, heldRows, unreadSurfaces } from './findingsCap.ts';
import { findPrompts, promptLine, unread } from './permission.ts';
import { CI_WAIT_CHECK_IN_MIN, checksOf, findStalls, type CheckRun, type Note, type Wake } from './stall.ts';
import { autoProofLine, checkInFrom, closingLines, handoffRefusal, memoryCheck, parseAutoProof, prSafe, validateStatusUpdate, type AutoProof, type Closing, type Trigger } from './status.ts';

type Facts = Omit<PlanInput, 'project' | 'others'> & {
  project: ProjectInput & { descriptionFile?: string };
  others?: (ProjectInput & { descriptionFile?: string })[];
  updates?: string[];
  updatesSince?: string; // the oldest update's time (default: 14 days back)
  branches?: string[];
  triggers?: Trigger[];
  unblock?: string[];
  index?: string;
  dispatcher?: string;
  teach?: string;
  queued?: string[];
  checkRuns?: Record<string, CheckRun[]>;
  headShas?: Record<string, string>;
  wakes?: Wake[];
  notes?: Note[];
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  contextTokens?: number;
  ruled?: Record<string, string>;
  run?: RunFacts;
  // CUL-2916: `autoProof` is the newest update's `Auto proof:` line, unchanged; `events` the
  // get_event read of each event it names (fresh checks them); `goEvent` the PM's typed
  // `auto <rows>` this run answers (its session and event uuid; `rows`: the marked rows it
  // names). CUL-2927: `openers`, per proof session, its user events from its first.
  autoProof?: string;
  events?: RawEvent[];
  openers?: Record<string, RawEvent[]>;
  projects?: { name: string; description: string }[];
  goEvent?: { session: string; event: string; rows?: string[] };
  unprovenAuto?: { row: string; why: string }[]; // set by load, never by the facts file
};

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

function load(file: string): Facts {
  const f = { ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Facts), allowlistKeys: allowlistKeysFromCode() ?? fail('could not read ALLOWLIST_FLAG_KEYS and ENGINE_KEYS from the code') };
  const desc = (p: ProjectInput & { descriptionFile?: string }) => ({
    ...p,
    description: p.description ?? (p.descriptionFile ? fs.readFileSync(p.descriptionFile, 'utf8') : fail(`no description for ${p.name}`)),
  });
  // Every command reads `Auto:` through the same proof check fresh launches on (CUL-2916):
  // an interactive wake launches `auto` rows unattended too, so an unproven row is not
  // confirmed anywhere, and the closing lines never carry it forward.
  const unprovenAuto = (f.previousAuto ?? []).map((row) => ({ row: normRow(row), why: whyUnproven(f, normRow(row)) })).filter((x): x is { row: string; why: string } => !!x.why);
  const previousAuto = (f.previousAuto ?? []).filter((r) => !unprovenAuto.some((u) => u.row === normRow(r)));
  return { ...f, previousAuto, unprovenAuto, project: desc(f.project), others: (f.others ?? []).map(desc) };
}

// The proofs this update carries: the previous line's, plus the typed turn this run answers
// for each row it confirms now. An `Auto:` row with none drops off (CUL-2916): louder, it
// waits for one typed auto instead of launching on a line any session could have written.
function proofsOf(f: Facts, confirmedNow: string[]): AutoProof[] {
  const fresh = f.goEvent ? confirmedNow.map((row) => ({ row, session: f.goEvent!.session, event: f.goEvent!.event })) : [];
  const mine = new Set(fresh.map((x) => x.row));
  return [...parseAutoProof(f.autoProof).filter((x) => !mine.has(x.row)), ...fresh];
}

// A row is written to `Auto:` only when its proof passes the same check fresh runs, the
// typed turn this run answers included (its get_event must be in `events`).
function closingOf(f: Facts, p: ReturnType<typeof planDispatch>, confirmedNow: string[] = f.goEvent?.rows ?? []): Closing {
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  const proofs = proofsOf(f, confirmedNow);
  const line = autoProofLine(proofs);
  const auto = [...new Set([...p.autoRows, ...confirmedNow])].filter((r) => !merged.has(r) && !whyUnproven({ ...f, autoProof: line }, r));
  return {
    dispatcher: f.dispatcher ?? '<this session>',
    teach: f.teach,
    checkIn: checkInFrom(f.triggers ?? [], p.alias, f.now),
    auto,
    queued: (f.queued ?? []).filter((r) => !merged.has(r)),
    proofs,
  };
}

// D9 (CUL-2869): plan and progress run on every wake, so both refuse past the hand-off
// limit, print the hand-off and exit 3 before anything else is printed to act on.
function handoffGate(f: Facts): void {
  const p = planDispatch(f);
  const refusal = handoffRefusal(f.contextTokens, f.project.name, p.alias, closingOf(f, p));
  if (refusal) {
    console.log(refusal);
    process.exit(3);
  }
}

function plan(f: Facts, shape: BoardShape): string {
  const p = planDispatch(f);
  const merged = new Map(
    p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => [v.row, (v.state as { pr: number }).pr] as [string, number]),
  );
  const out: string[] = [];
  const say = (s = '') => out.push(s);
  say(`/dispatch · ${p.alias} · facts as of ${f.now} (dry run: nothing is written)`);
  say(`Slots: ${p.arithmetic}`);
  say(`       waiting on the PM ${p.subLimits.waitingOnPm} of 3 · writes production ${p.subLimits.writesProduction} of 3 · migrations ${p.subLimits.migrations} of 1`);
  say(`       parked (no slot, files reserved): ${p.parked.map((x) => x.label).join('; ') || 'nothing'}`);
  say(
    p.queue
      ? `PM queue: ${p.queue.actionable} actionable of ${p.queue.cap} (${p.queue.parked} parked until their track starts)${p.queue.over ? ': over the cap, so only rows that bring no new decision are proposed' : ''}`
      : 'PM queue: not read (no pmQueue in the facts), so the cap holds nothing',
  );
  if (!f.appliedMigrations) say('       (no applied-migrations list given: every PR migration reads as unapplied, so an idle one parks)');
  say(`Migrations: next free number ${p.nextMigration}${p.clashes.map((c) => `; ${c.number} held by ${c.keeps} and ${c.renumbers.join(', ')} (the later renumbers)`).join('')}`);
  const shared = p.reservations.filter((r) => r.holders.length > 1);
  if (shared.length) say(`Files held twice: ${shared.map((r) => `${r.file} (${r.holders.join(', ')})`).join('; ')}`);
  say(`Holding rows on you: ${p.pmHolds.slice(0, 3).map((h) => `${h.text} (frees ${h.freesOutright.length}, holds ${h.rowsHeld.length})`).join('; ') || 'nothing'}`);
  if (p.gateHolds.length) say(`Release and GA gates: ${p.gateHolds.map((h) => `${h.text} (holds ${h.rowsHeld.map((r) => `PR-${r}`).join(', ')})`).join('; ')}`);
  const scope = scopeFromPlan(p, Object.fromEntries(Object.entries(f.issues).map(([k, i]) => [k, i.createdAt])), f.now);
  say(scopeLine(scope));
  say(p.sort ? p.sort.digest : 'Found since last run: the sort did not run (no findings in the facts file)');
  say(findingsLine(p.findingsByRow));
  // The open findings the sort read, plus every closed issue in the facts (the class count
  // reads closed ones too, and the sort never sees them).
  const noSurface = unreadSurfaces((f.findings ?? []).filter((c) => !c.open || p.sort?.sorted.some((x) => x.id === c.id && x.finding)));
  if (noSurface.length) say(`Class stop: no surface read for ${noSurface.join(', ')}, so they count toward no class (add each one's surface to the facts)`);
  for (const a of p.alarms) {
    say(`Alarm (${a.kind}): ${a.fork}`);
    say(`    holds ${[...a.holdsRows.map((r) => `PR-${r}`), ...a.holdsCandidates].join(', ') || 'nothing unlaunched'}; ${a.stopgap ? `file a ${LIVE_HARM} stopgap issue (${a.stopgapWhy})` : `no stopgap (${a.stopgapWhy})`}`);
  }
  say();
  say(`Proposed (rank order): ${p.proposal.map((r) => `PR-${r}`).join(', ') || 'none'}`);
  say(`Recommended (on the path): ${p.recommended.map((r) => `PR-${r}`).join(', ') || (p.page.doneMeans ? 'none' : 'none: the page has no Done means (rows): line (Unblock kind g)')}`);
  if (!p.page.shipBar) say('Ship bar: the page has no Ship bar: line, so hardening has no stated end (Unblock kind g)');
  for (const r of p.proposal) {
    const v = p.verdicts.find((x) => x.row === r)!;
    const g = v.gate;
    say(` PR-${r}  ${v.what}  · ${g.mode.toLowerCase()}`);
    say(`    ${v.onPath ? 'on the path' : 'off the path (never recommended, auto or queued)'}. Asks you ≈ ${v.asks.n}: ${v.asks.parts.join(', ') || 'nothing unless it stops'}.`);
    say(`    ${g.line === 'plan' ? `plan-gated: ${g.planGated.join(', ')}` : 'routine'}${g.kept === 'none' ? ' · kept: none' : ` · kept: ${g.kept}`} · auto-eligible: ${autoEligible(g) && v.onPath ? 'yes' : 'no'}${v.flags.length ? ` · ⚠ ${v.flags.join(' · ')}` : ''}`);
  }
  say(`Ready but over the cap: ${p.overCap.map((r) => `PR-${r}`).join(', ') || 'none'}`);
  if (p.queueHeld.length)
    say(`Ready, held while your queue is over its cap ("go <row>" still launches one now): ${p.queueHeld.map((h) => `PR-${h.row} (${h.brings.join(', ')})`).join('; ')}`);
  say('Held:');
  for (const v of p.verdicts.filter((x) => x.row && !x.ready && x.state.kind !== 'merged')) say(` PR-${v.row} — ${v.reasons.join('; ')}`);
  say(`Auto (confirmed, unmerged): ${p.autoRows.map((r) => `PR-${r}`).join(', ') || 'none'}`);
  const offAuto = p.autoRows.filter((r) => !p.verdicts.find((v) => v.row === r)?.onPath);
  for (const u of f.unprovenAuto ?? []) say(`    PR-${u.row} dropped from Auto: (CUL-2916): ${u.why}`);
  if (offAuto.length) say(`    off the path, so never launched auto: ${offAuto.map((r) => `PR-${r}`).join(', ')}`);
  if (p.sort) {
    const s = p.sort;
    say();
    say(`No row on the page (door 3 only): ${s.noRow.length ? '' : 'nothing'}`);
    for (const n of s.noRow)
      say(` ${n.id} — ${n.title} → proposed PR-${n.pr}${n.after ? `, after ${n.after}` : ''}, blocks PR-${n.blocks}${n.migration ? ' ⚠ migration' : ''}${n.outside ? ' (filed outside the project)' : ''}${p.alarmHeld[n.id] ? ` · held: ${p.alarmHeld[n.id]}` : ''}`);
    say(`Live fixes (door 1, "go CUL-NNN" launches via --row): ${s.liveFixes.length ? '' : 'nothing'}`);
    for (const l of s.liveFixes) say(` ${l.id} — ${l.title}, ${l.project}, ${l.claimed ? 'claimed' : `unclaimed since ${l.since}`}; prompt line: ${l.stopgap}`);
    if (s.unlink.length) say(`Parked but holding a row ("unlink CUL-NNN"): ${s.unlink.map((u) => `${u.id} — ${u.targets.join(', ')}`).join('; ')}`);
    say(`Sort writes (each with its comment quoting why): ${s.writes.length ? '' : 'nothing'}`);
    for (const w of s.writes) say(` ${w.issue}: ${w.write} — ${w.why}`);
    say('The read, per finding:');
    for (const x of s.sorted.filter((y) => y.finding)) say(` ${x.id} — door ${x.door}${x.park ? ` (${x.park})` : ''}: ${x.why.join('; ')}`);
  }
  // CUL-1623: a child idle on a green, mergeable PR never wakes on its own. Its checks are
  // read here from the raw runs, never judged by hand (one passed run is not a green PR).
  if (f.checkRuns) {
    // Fail loudly rather than guess: runs without the sha they were read on cannot be noted
    // once per head, and a missing wake list would make every child waiting on the PM look
    // unheld (a fresh dispatcher re-reads the wakes from its predecessor's transcript).
    const noSha = Object.keys(f.checkRuns).filter((n) => !f.headShas?.[n]);
    if (noSha.length) fail(`checkRuns without headShas for #${noSha.join(', #')}: read both in the same moment`);
    if (!f.wakes) fail('checkRuns without wakes: list every /dispatch wake received (an empty list if none)');
    const stalls = findStalls({
      now: f.now,
      alias: p.alias,
      launches: f.launches,
      prs: f.prs.map((pr) => ({ ...pr, headSha: f.headShas?.[pr.number], checks: f.checkRuns?.[pr.number] ? checksOf(f.checkRuns[pr.number]) : undefined })),
      sessions: f.sessions,
      parked: p.parked.map((x) => x.pr),
      wakes: f.wakes,
      notes: f.notes ?? [],
      overCap: heldRows(p.findingsByRow),
    });
    say();
    say(`Idle children: ${stalls.length ? '' : 'none'}`);
    for (const s of stalls) {
      if (s.kind === 'ci-wait') say(` ${s.row} #${s.pr} — idle while its checks run: keep a check-in ~${CI_WAIT_CHECK_IN_MIN} min out`);
      else if (s.heldBy) say(` ${s.row} #${s.pr} — stalled; the note is held: ${s.heldBy}`);
      else if (s.notedAt) say(` ${s.row} #${s.pr} — stalled; this head was noted at ${s.notedAt}, so nothing is sent again`);
      else {
        say(` ${s.row} #${s.pr} — stalled: send_message to ${s.session}:`);
        for (const l of s.note!.split('\n')) say(`    ${l}`);
      }
    }
  }
  // CUL-2903: a child on a permission dialog can send nothing, so this read is its only voice.
  say();
  if (!f.needsAction) say('Permission prompts (Needs you): not read; add needsAction from get_session for every launched child');
  else {
    const prompts = findPrompts({ alias: p.alias, launches: f.launches, sessions: f.sessions, needsAction: f.needsAction, titles: f.titles, wakes: f.wakes ?? [] });
    const missing = unread({ alias: p.alias, launches: f.launches, sessions: f.sessions, needsAction: f.needsAction });
    say(`Permission prompts (Needs you): ${prompts.length || missing.length ? '' : 'none'}`);
    for (const x of prompts) say(` ${promptLine(x)}`);
    if (missing.length) say(` not read for ${missing.join(', ')}: add each to needsAction from get_session`);
  }
  if (f.updates || f.branches) {
    const d = memoryCheck({ slugs: [...new Set([p.slug, p.nameSlug])], updates: f.updates ?? [], branches: f.branches ?? [], prs: f.prs, mergedRows: merged, now: f.now, since: f.updatesSince ?? new Date(new Date(f.now).getTime() - 14 * 86_400_000).toISOString() });
    say();
    say(`Memory against GitHub: ${d.length ? '' : 'agrees'}`);
    for (const x of d) say(` - ${x}`);
  }
  say();
  say('Closing lines for this run\'s status update:');
  for (const l of closingLines(closingOf(f, p))) say(`  ${l}`);
  say();
  const board = renderBoard({ plan: p, now: f.now, shape, unblock: f.unblock, index: f.index });
  const errs = validateBoard(board, { now: f.now, merged: new Set(merged.keys()), rows: new Set(p.verdicts.map((v) => v.row)) });
  say(`Board (${shape}; ${errs.length ? `REFUSED: ${errs.join('; ')}` : 'parses'}):`);
  say(board);
  return out.join('\n');
}

// The progress update (CUL-1624). It reads `wakes` (above) and two more facts:
// `progressSince` (the newest `**/dispatch progress**` update's time) and, for a project with
// no run-order table, `projectIssues` (every issue: id, state type, milestone, labels,
// parent). The owner's address is an argument read from the session context, never a fact
// in a file.
type ProgressFacts = Facts & { progressSince?: string; projectIssues?: ProjectIssue[] };

function progress(f: ProgressFacts): { alias: string; text: string } {
  const p = planDispatch(f);
  const own = f.launches.filter((l) => l.project === p.alias);
  const table = p.verdicts.some((v) => v.row);
  const units = table ? unitsFromPlan(p, f.prs) : unitsFromIssues(f.projectIssues ?? [], own, f.prs, f.queued ?? []);
  const flying = units.filter((u) => u.state === 'running' || u.state === 'open').length;
  const text = renderProgress({
    alias: p.alias,
    now: f.now,
    since: f.progressSince ?? sinceOf([], f.now),
    units,
    launches: own,
    wakes: f.wakes,
    cycles: cyclesFrom(own, f.prs),
    repoCycles: cyclesFrom(f.launches, f.prs),
    next: table ? nextFromPlan(p) : nextFromQueued(f.queued ?? []),
    holds: table
      ? holdsFromPlan(p)
      : (f.projectIssues ?? []).filter((i) => i.labels?.includes('Waiting on PM') && !['completed', 'canceled', 'duplicate'].includes(i.stateType)).map((i) => ({ text: `${i.id} (Waiting on PM)` })),
    index: f.index,
    slots: p.slots + flying,
    scope: table
      ? scopeFromPlan(p, Object.fromEntries(Object.entries(f.issues).map(([k, i]) => [k, i.createdAt])), f.now)
      : scopeFromIssues(f.projectIssues ?? [], f.now),
  });
  return { alias: p.alias, text };
}

const [cmd, a, b, ...rest] = process.argv.slice(2);
const flags = [a, b, ...rest];
// The digest is the default Board (D4, CUL-1622): the PM reads the digests, not a table.
const shape: BoardShape = flags.includes('--board') ? (flags[flags.indexOf('--board') + 1] as BoardShape) || 'digest' : 'digest';
if (cmd === 'plan' && a) {
  const f = load(a);
  handoffGate(f);
  const text = plan(f, shape);
  const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
  console.log(flags.includes('--for-pr') ? prSafe(text, keep) : text);
} else if (cmd === 'check-update' && a && b) {
  const f = load(b);
  const p = planDispatch(f);
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  const errs = validateStatusUpdate(fs.readFileSync(a, 'utf8'), { now: f.now, mergedRows: merged });
  console.log(errs.length ? `REFUSED:\n${errs.map((e) => ` - ${e}`).join('\n')}` : 'OK');
  process.exit(errs.length ? 1 : 0);
} else if (cmd === 'check-board' && a && b) {
  const f = load(b);
  const p = planDispatch(f);
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  const errs = validateBoard(fs.readFileSync(a, 'utf8'), { now: f.now, merged, rows: new Set(p.verdicts.map((v) => v.row)) });
  console.log(errs.length ? `REFUSED:\n${errs.map((e) => ` - ${e}`).join('\n')}` : 'OK');
  process.exit(errs.length ? 1 : 0);
} else if (cmd === 'progress' && a) {
  const f = load(a) as ProgressFacts;
  handoffGate(f);
  const { alias, text } = progress(f);
  if (flags.includes('--email')) console.log(JSON.stringify(progressEmail(text, alias, f.now, flags[flags.indexOf('--email') + 1]), null, 2));
  else {
    const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
    console.log(flags.includes('--for-pr') ? prSafe(text, keep) : text);
  }
} else if (cmd === 'preflight' && a) {
  console.log(renderPreflight(preflight(load(a))));
} else if (cmd === 'go-project' && a) {
  const f = load(a);
  const go = goProject(preflight(f));
  if (!go.ok) {
    console.log(`REFUSED: go project waits on ${go.refused.length} open ruling${go.refused.length === 1 ? '' : 's'}:\n${go.refused.map((r) => ` - ${r}`).join('\n')}`);
    process.exit(1);
  }
  const p = planDispatch(f);
  console.log(`Mark auto on the page (one linear.sh project update, a replace on its row's raw line): ${go.marks.map((r) => `PR-${r}`).join(', ') || 'nothing'}`);
  for (const w of go.withheld) console.log(`Withheld PR-${w.row}: ${w.why} (its own word)`);
  console.log('A typed `go project` names no row, and a `go <rows>` is a pick, so neither is an Auto proof (CUL-2916, CUL-2927): these rows launch unattended only after the PM types `auto <rows>` in this project\'s dispatcher (pass that turn as goEvent, its get_event in events, the session\'s first turns in openers).');
  console.log("Closing lines for this run's status update:");
  for (const l of closingLines(closingOf(f, p, go.auto.filter((r) => !p.autoRows.includes(r))))) console.log(`  ${l}`);
} else if (cmd === 'readout' && a) {
  const f = load(a);
  console.log(readout(planDispatch(f), f.run ?? fail('readout needs `run` in the facts file')));
} else if (cmd === 'fresh' && a) {
  const ev = flags.includes('--event') ? flags[flags.indexOf('--event') + 1] : undefined;
  const m = /^merge:#?(\d+)$/.exec(ev ?? '');
  const event: FreshEvent = m ? { kind: 'merge', pr: Number(m[1]) } : ev === 'reconcile' ? { kind: 'reconcile' } : fail('fresh needs --event merge:<n> or --event reconcile');
  const f = load(a);
  if (!f.dispatcher) fail('fresh needs `dispatcher`: the newest update\'s Dispatcher: line, carried unchanged');
  const p = planDispatch(f);
  const r = freshDispatch(f, event, p);
  console.log(renderFresh(r));
  for (const u of f.unprovenAuto ?? []) console.log(`Dropped from Auto: (CUL-2916): PR-${u.row} — ${u.why}`);
  if (!r.refused) {
    console.log("Closing lines for this run's status update (post it only if it launched):");
    for (const l of closingLines(closingOf(f, p))) console.log(`  ${l}`);
  }
} else if (cmd === 'claim' && a && b && rest[0]) {
  const f = JSON.parse(fs.readFileSync(a, 'utf8')) as { now?: string; comments?: RawComment[] };
  const ok = (c: RawComment) => typeof c?.id === 'string' && !!c.id && typeof c.body === 'string' && typeof c.createdAt === 'string';
  if (!f.now || !Array.isArray(f.comments) || !f.comments.every(ok)) fail('claim needs `now` and `comments`: every comment on the issue, raw, each with a string id, body and createdAt');
  const won = claimWinner(claimsFromComments(b, f.comments), b, rest[0], f.now);
  console.log(won ? `WON: ${b} is this run's (comment ${rest[0]}): launch` : `YIELD: an earlier live claim holds ${b}: delete this run's claim and launch nothing`);
  process.exit(won ? 0 : 1);
} else {
  fail('usage: cli.ts plan <facts.json> [--board digest|table] [--for-pr] | check-update <update.md> <facts.json> | check-board <board.md> <facts.json> | progress <facts.json> [--for-pr] [--email <owner>] | preflight|go-project|readout <facts.json> | fresh <facts.json> --event merge:<n>|reconcile | claim <comments.json> <CUL-NNN> <claim comment id>');
}
