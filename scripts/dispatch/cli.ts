// /dispatch's deterministic half, run by the dispatcher (CUL-1615). The I/O shell: it
// reads ONE facts file the dispatcher wrote from its tool reads (Linear, GitHub, the
// sessions, the routines, `date -u`) and this session's own record (record.ts), runs the pure
// modules beside it, and prints. It makes no network call and writes nothing, so every run is
// a zero-write dry run; the dispatcher does the writes dispatch.md lists, with the text this
// prints.
//
//   node --experimental-strip-types scripts/dispatch/cli.ts plan <facts.json> [--board digest|table] [--for-pr [CUL-NNN …]]
//   node --experimental-strip-types scripts/dispatch/cli.ts check-update <update.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts check-board <board.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts progress <facts.json> [--for-pr [CUL-NNN …]] [--email <owner>]
//   node --experimental-strip-types scripts/dispatch/cli.ts readout <facts.json>
//
// facts.json: PlanInput (plan.ts) with each project's `description` given inline or as
// `descriptionFile` (a path) and its `url`, plus optional `updates` (the `**/dispatch run**`
// and `**/dispatch pause**` bodies, newest first) with `updatesSince` (the oldest one's
// time), `branches` (remote branch names), `triggers` (list_triggers), `unblock`
// (U lines), `index` (the ruling index id), `dispatcher` (this session's id), `teach`,
// `queued`, and for the stalled-child check (CUL-1623) `checkRuns` (PR number → its head's
// `get_check_runs` list), `headShas` (PR number → head sha), `wakes` (the children's
// `/dispatch wake` messages this session received) and `notes` (the `/dispatch note`s it sent).
// CUL-2903: `needsAction` (session → get_session's post_turn_summary.needs_action) and
// `titles` (session → its title): a child on a permission prompt goes under Needs you.
// `pmQueue` (every open `Waiting on PM` issue: id, labels, projectStarted; the D4 cap, CUL-2877).
// `mainRuns` (main's CI runs, raw from GitHub, newest page): a broken main pauses the go.
//
// The one go (CUL-3367 R6, go.ts) is never a fact. This reads it from the session's own
// record and the newest update's `Go:` line, prints the `get_event` reads that prove it, and
// lists what it starts. The session's size and the weekly meters come from the record too.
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
// The kickoff (preflight.ts) is part of `plan` for a project with no go: `ruled` (an After
// ruling's key → the PM's words, from each `**Ruled before kickoff**` comment) feeds it.
// `run` (preflight.ts RunFacts) feeds readout.
//
// `--for-pr [CUL-NNN …]` breaks every issue id but the ones listed, so the output can be
// pasted into a PR body without its merge closing them (status.ts, prSafe).

import * as fs from 'node:fs';

import { renderBoard, validateBoard, type BoardShape } from './board.ts';
import { goState, isDaytime, notLanded, parseGoLine, pausesOf, type GoState, type MainRun, type ProjectRef } from './go.ts';
import { planDispatch, type Plan, type PlanInput, type ProjectInput } from './plan.ts';
import { aliasOf, parsePage } from './page.ts';
import { kickoff, readout, renderKickoff, type RunFacts } from './preflight.ts';
import { cyclesFrom, holdsFromPlan, nextFromPlan, nextFromQueued, progressEmail, renderProgress, scopeFromIssues, scopeFromPlan, scopeLine, sinceOf, unitsFromIssues, unitsFromPlan, type ProjectIssue } from './progress.ts';
import { allowlistKeysFromCode } from './codeFacts.ts';
import { LIVE_HARM } from './sort.ts';
import { findingsLine, heldRows, unreadSurfaces } from './findingsCap.ts';
import { findPrompts, promptLine, unread } from './permission.ts';
import { ownSession, readOwnRecord, type SessionRecord } from './record.ts';
import { CI_WAIT_CHECK_IN_MIN, checksOf, findStalls, type CheckRun, type Note } from './stall.ts';
import { checkInFrom, closingLine, closingLines, handoffLines, memoryCheck, pausePosted, prSafe, runUpdates, validateStatusUpdate, type Closing, type Trigger } from './status.ts';
import { PUBLIC_BUILD_SHIPPED } from '../steward/selfMerge.ts';

type Facts = Omit<PlanInput, 'project' | 'others' | 'go'> & {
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
  notes?: Note[];
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  mainRuns?: MainRun[] | { workflow_runs: MainRun[] };
  ruled?: Record<string, string>;
  run?: RunFacts;
};

// What `load` adds to the facts file: the go as go.ts read it, and this session's record.
type Loaded = Omit<Facts, 'mainRuns'> & Pick<PlanInput, 'go'> & { mainRuns?: MainRun[]; ref: ProjectRef; state: GoState; carried?: string; pausedAt?: string; record?: SessionRecord };

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

function load(file: string): Loaded {
  const f = { ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Facts), allowlistKeys: allowlistKeysFromCode() ?? fail('could not read ALLOWLIST_FLAG_KEYS and ENGINE_KEYS from the code') };
  const desc = (p: ProjectInput & { descriptionFile?: string }) => ({
    ...p,
    description: p.description ?? (p.descriptionFile ? fs.readFileSync(p.descriptionFile, 'utf8') : fail(`no description for ${p.name}`)),
  });
  const project = desc(f.project);
  const ref: ProjectRef = { name: project.name, alias: aliasOf(project.name, parsePage(project.description)), url: project.url };
  const record = readOwnRecord(process.env);
  // The newest update that names a go: one posted before its reads were made may say none.
  const carried = runUpdates(f.updates ?? []).map((u) => closingLine(u, 'Go')).find((l) => parseGoLine(l));
  const state = goState({ project: ref, now: f.now, self: ownSession(process.env), record, carried, publicBuild: PUBLIC_BUILD_SHIPPED });
  const pauses = [state.kind === 'live' ? state.pausedAt : undefined, pausePosted(f.updates ?? [], f.now)].filter((x): x is string => !!x);
  const pausedAt = pauses.sort((x, y) => new Date(y).getTime() - new Date(x).getTime())[0];
  // `go` is set here and nowhere else: a `go` in the facts file is dropped.
  const mainRuns = Array.isArray(f.mainRuns) ? f.mainRuns : f.mainRuns?.workflow_runs;
  return { ...f, project, others: (f.others ?? []).map(desc), mainRuns, ref, record, carried, state, pausedAt, go: state.kind === 'live' ? state.go : undefined };
}

function closingOf(f: Loaded, p: Plan): Closing {
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  return {
    dispatcher: f.dispatcher ?? ownSession(process.env) ?? '<this session>',
    teach: f.teach,
    checkIn: checkInFrom(f.triggers ?? [], p.alias, f.now),
    // A pointer whose reads are not made yet is carried on, never dropped.
    go: f.go ?? (f.state.kind === 'unread' ? parseGoLine(f.carried) : undefined),
    queued: (f.queued ?? []).filter((r) => !merged.has(r)),
  };
}

const prs = (xs: string[]) => xs.map((r) => `PR-${r}`).join(', ');

// The go, first in the output: what it covers, what stops it, and what starts now.
function goSection(f: Loaded, p: Plan): string[] {
  const s = f.state;
  if (s.kind === 'ended') return ["One go: ended with the first public build, so every row needs the PM's pick until they say otherwise."];
  if (s.kind === 'unread' && s.blind) return ["One go: this session's own record was not read, so none can be found or offered here. Every row needs a typed pick; tell the PM."];
  if (s.kind === 'unread')
    return [
      'One go: found, not checked yet. Make these reads, then run plan again; nothing starts under it before that:',
      ...s.reads.map((r) => ` get_event · session_id ${r.session} · event_uuid ${r.event}`),
      ...(s.list ? [` list_events · session_id ${s.list} · kinds ["user"] · limit 40 (the platform keeps the message under another id)`] : []),
    ];
  if (s.kind === 'none') return [`One go: none${s.why ? ` (${s.why})` : ''}`];
  const go = s.go;
  const lines = [`One go: typed ${go.at} in ${go.session}, covering ${go.rows.length} row${go.rows.length === 1 ? '' : 's'}${go.except.length ? `, ${prs(go.except)} left out` : ''}`];
  const pauses = pausesOf({
    now: f.now, go, plan: p, pausedAt: f.pausedAt, mainRuns: f.mainRuns,
    launches: f.launches, sessions: f.sessions, prs: f.prs, wakes: f.wakes, needsAction: f.needsAction, titles: f.titles,
    meters: f.record?.meters, metersAt: f.record?.metersAt,
  });
  for (const x of pauses.stop) lines.push(` Paused: ${x}`);
  for (const x of pauses.read) lines.push(` Not read, so nothing starts yet: ${x}`);
  for (const x of [...pauses.note, ...(s.ignored ? [`${s.ignored}. Answer it; the go stands`] : [])]) lines.push(` Note: ${x}`);
  const night = !isDaytime(f.now);
  if (!p.launch.length) lines.push('Start now: none');
  else if (pauses.stop.length || pauses.read.length) lines.push(`Ready under the go, and held by the line${pauses.stop.length + pauses.read.length > 1 ? 's' : ''} above: ${prs(p.launch)}`);
  else if (night) lines.push(`Ready under the go, held for the night (10 PM to 7 AM): ${prs(p.launch)}. Arm one check-in for 07:30.`);
  else {
    lines.push(`Start now, no word needed: ${prs(p.launch)}`);
    for (const r of p.launch) lines.push(...rowLines(p, r));
  }
  const mine = p.goHeld.filter((h) => h.by === 'dispatch');
  if (mine.length) lines.push('Covered, and yours to put right before they start (then run plan again):', ...mine.map((h) => ` PR-${h.row} — ${h.why}`));
  const out = p.goHeld.filter((h) => h.by === 'out').map((h) => h.row);
  if (out.length) lines.push(`Left out of the go: ${prs(out)} ("go ${out[0]}" starts one)`);
  return lines;
}

function rowLines(p: Plan, r: string): string[] {
  const v = p.verdicts.find((x) => x.row === r)!;
  const g = v.gate;
  const why = p.goHeld.find((h) => h.row === r)?.why;
  return [
    ` PR-${r}  ${v.what}  · ${g.mode.toLowerCase()}`,
    ...(why ? [`    Needs a word: ${why}.`] : []),
    `    ${v.onPath ? 'on the path' : 'off the path (never recommended, never on a go, never queued)'}. Asks you ≈ ${v.asks.n}: ${v.asks.parts.join(', ') || 'nothing unless it stops'}.`,
    `    ${g.line === 'plan' ? `plan-gated: ${g.planGated.join(', ')}` : 'routine'}${g.kept === 'none' ? ' · kept: none' : ` · kept: ${g.kept}`}${v.flags.length ? ` · ⚠ ${v.flags.join(' · ')}` : ''}`,
  ];
}

function plan(f: Loaded, shape: BoardShape): string {
  const p = planDispatch(f);
  const merged = new Map(
    p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => [v.row, (v.state as { pr: number }).pr] as [string, number]),
  );
  const out: string[] = [];
  const say = (s = '') => out.push(s);
  say(`/dispatch · ${p.alias} · facts as of ${f.now} (dry run: nothing is written)`);
  for (const l of goSection(f, p)) say(l);
  say(`Slots: ${p.arithmetic}`);
  say(`       waiting on the PM ${p.subLimits.waitingOnPm} of 3 · writes production ${p.subLimits.writesProduction} of 3 · migrations ${p.subLimits.migrations} of 1`);
  say(`       parked (no slot, files reserved): ${p.parked.map((x) => x.label).join('; ') || 'nothing'}`);
  say(
    p.queue
      ? `PM queue: ${p.queue.actionable} actionable of ${p.queue.cap} (${p.queue.parked} parked until their track starts)${p.queue.over ? ': over the cap (a new project\'s offer says so; it holds no row)' : ''}`
      : 'PM queue: not read (no pmQueue in the facts)',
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
  say(`Proposed, each needing a pick (rank order): ${prs(p.proposal) || 'none'}`);
  say(`Recommended (on the path): ${p.recommended.map((r) => `PR-${r}`).join(', ') || (p.page.doneMeans ? 'none' : 'none: the page has no Done means (rows): line (Unblock kind g)')}`);
  if (!p.page.shipBar) say('Ship bar: the page has no Ship bar: line, so hardening has no stated end (Unblock kind g)');
  for (const r of p.proposal) for (const l of rowLines(p, r)) say(l);
  say(`Ready but over the cap${f.go ? ' (one the go covers starts as a slot frees)' : ''}: ${prs(p.overCap) || 'none'}`);
  say('Held:');
  for (const v of p.verdicts.filter((x) => x.row && !x.ready && x.state.kind !== 'merged')) say(` PR-${v.row} — ${v.reasons.join('; ')}`);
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
      prs: f.prs.map((pr) => ({ ...pr, headSha: f.headShas?.[pr.number], checks: f.checkRuns?.[pr.number] ? checksOf(f.checkRuns[pr.number], pr.files) : undefined })),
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
        say(`    ${s.note}`);
      }
    }
  }
  // CUL-2903: a child on a permission dialog can send nothing, so this read is its only voice.
  say();
  if (!f.needsAction) say('Permission prompts (Needs you): not read; add needsAction from get_session for every launched child');
  else {
    const prompts = findPrompts({ alias: p.alias, launches: f.launches, sessions: f.sessions, needsAction: f.needsAction, titles: f.titles, wakes: f.wakes ?? [] });
    const missing = unread({ alias: p.alias, launches: notLanded(p.alias, f, p), sessions: f.sessions, needsAction: f.needsAction });
    say(`Permission prompts (Needs you): ${prompts.length || missing.length ? '' : 'none'}`);
    for (const x of prompts) say(` ${promptLine(x)}`);
    if (missing.length) say(` not read for ${missing.join(', ')}: add each to needsAction from get_session`);
  }
  if (f.updates || f.branches) {
    const d = memoryCheck({ slugs: [...new Set([p.slug, p.nameSlug])], updates: runUpdates(f.updates ?? []), branches: f.branches ?? [], prs: f.prs, mergedRows: merged, now: f.now, since: f.updatesSince ?? new Date(new Date(f.now).getTime() - 14 * 86_400_000).toISOString() });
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
  // A project with no go, or one the PM paused: the kickoff, ending in the one thing to type.
  const paused = f.state.kind === 'live' && !!f.pausedAt && new Date(f.pausedAt).getTime() > new Date(f.state.go.at).getTime();
  if (f.record && (f.state.kind === 'none' || paused)) {
    const started = p.verdicts.some((v) => v.state.kind === 'merged') || f.launches.some((l) => l.project === p.alias);
    say(renderKickoff(kickoff(p, f.ref, { ruled: f.ruled, started, productionLib: f.productionLib }), p));
    say();
  }
  for (const l of handoffLines(f.record?.tokens, f.project.name, p.alias, closingOf(f, p))) say(l);
  return out.join('\n');
}

// The progress update (CUL-1624). It reads `wakes` (above) and two more facts:
// `progressSince` (the newest `**/dispatch progress**` update's time) and, for a project with
// no run-order table, `projectIssues` (every issue: id, state type, milestone, labels,
// parent). The owner's address is an argument read from the session context, never a fact
// in a file.
type ProgressFacts = Loaded & { progressSince?: string; projectIssues?: ProjectIssue[] };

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
  const text = plan(load(a), shape);
  const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
  console.log(flags.includes('--for-pr') ? prSafe(text, keep) : text);
} else if (cmd === 'check-update' && a && b) {
  const f = load(b);
  const p = planDispatch(f);
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  const errs = validateStatusUpdate(fs.readFileSync(a, 'utf8'), { now: f.now, mergedRows: merged, go: closingOf(f, p).go });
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
  const { alias, text } = progress(f);
  if (flags.includes('--email')) console.log(JSON.stringify(progressEmail(text, alias, f.now, flags[flags.indexOf('--email') + 1]), null, 2));
  else {
    const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
    console.log(flags.includes('--for-pr') ? prSafe(text, keep) : text);
  }
} else if (cmd === 'readout' && a) {
  const f = load(a);
  console.log(readout(planDispatch(f), f.run ?? fail('readout needs `run` in the facts file')));
} else {
  fail('usage: cli.ts plan <facts.json> [--board digest|table] [--for-pr] | check-update <update.md> <facts.json> | check-board <board.md> <facts.json> | progress <facts.json> [--for-pr] [--email <owner>] | readout <facts.json>');
}
