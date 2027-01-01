// /dispatch's deterministic half, run by the dispatcher (CUL-1615). The I/O shell: it
// reads ONE facts file the dispatcher wrote from its tool reads (Linear, GitHub, the
// sessions, the routines, `date -u`) and this session's own record (record.ts), runs the pure
// modules beside it, and prints. It writes nothing, and its one network call is a fetch of main,
// for what main says now (codeFacts.ts); the dispatcher does the writes dispatch.md lists, with the
// text this prints.
//
//   node --experimental-strip-types scripts/dispatch/cli.ts plan <facts.json> [--row] [--board digest|table] [--for-pr [CUL-NNN …]]
//   node --experimental-strip-types scripts/dispatch/cli.ts check-update <update.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts check-board <board.md> <facts.json>
//   node --experimental-strip-types scripts/dispatch/cli.ts progress <facts.json> [--for-pr [CUL-NNN …]]
//   node --experimental-strip-types scripts/dispatch/cli.ts readout <facts.json>
//
// facts.json: PlanInput (plan.ts) with each project's `description` given inline or as
// `descriptionFile` (a path) and its `url`, plus `updates` (every `**/dispatch run**`,
// `**/dispatch core**` and `**/dispatch pause**` update as `{ body, createdAt }`; this project's launch lines are
// read from them too) with `updatesSince` (how far back they were read, or `all`), `branches` (remote branch
// names), `triggers` (list_triggers' answer), `unblock` (U lines), `index` (the ruling index id),
// `teach`, `mainRuns` (main's workflow runs, raw), `issues` with every row's sub-issues among them
// and each one's `parentId` and `createdAt` (how a part of a row is told from the row, and from a
// find filed as one since), and for the stalled-child check (CUL-1623) `checkRuns` (PR number → its
// head's `get_check_runs` answer), `headShas` (PR number → head sha), `wakes` (the children's
// `/dispatch wake` messages this session received) and `notes` (the `/dispatch note`s it sent).
// CUL-2903: `needsAction` (session → get_session's post_turn_summary.needs_action) and `titles`
// (session → its title): a child on a permission prompt goes under Needs you. facts.ts checks every
// one of these, and nothing starts over one it cannot read. `sessions` also holds the session the
// newest update names as the dispatcher, and every launched child.
//
// What the PM typed is never a fact (CUL-3367 R6, go.ts): this reads it from the session's own
// record and the updates' closing lines, prints the `get_event` reads that prove the go, and
// lists what starts. The weekly meters come from the record too, and so does a shortening of the
// session since its rules were last read whole: `plan` opens with that.
// `heard` is the one thing the dispatcher adds: what a message meant that is in no form the
// script reads, in the forms words.ts lists (`{ "<the message's id>": "skip 07" }`), or what was
// typed where the script cannot see (`{ "<the session's id>": "nothing" }`). `picked`: the rows
// the PM named, each with the time it was typed (`{ "07": "<UTC>" }`), only where the record
// itself was not read.
// The time is this machine's: facts older than half an hour start nothing, since a pause, a
// merge or another session's launch may have landed since. `DISPATCH_CLOCK` sets it for the
// tests, which fetch nothing.
// `--row` is the run that launches one issue with no row: the kickoff and its offer stay out.
//
// The sort and the alarms (CUL-1872; dispatch.md § The sort, step 1): `findings` (every
// candidate step 1's three reads returned: `Candidate` in sort.ts, with the dispatcher's
// reading of the keys, migrations and live surfaces each one's code sits behind),
// `appConfig` (production `select key, value from app_config`, read-only through the
// production-read hook, as `{ key: value }`; `null` when the read failed; the keys read
// through the allowlist resolver come from the code, never the facts file, below),
// `ownAccounts` (the PM's own account ids, from production: a key on for these alone reaches nobody
// else), `goLives` (key → its go-live issue), `roots` (each issue with a `Forecast:` line: id,
// description and what its output sits behind), `rowOutputs` (a row's issue → the same),
// each finding's `priority` (Linear's number; the wave takes the most serious first), `skippedAt`
// (when its newest `**Skipped for the run order**` was posted) and `unusual` (wave.ts), `lastRun`, and each issue's `createdAt` (the scope line, the follow-up alarm). The script decides every door; the
// dispatcher makes the writes it prints, with the reasons it prints.
//
// The findings cap and the class stop (CUL-2992, findingsCap.ts): per finding, `surface`
// (the write path, surface or screen it is one instance of; the project's closed findings are
// passed too, so the class count sees what was filed) and `classBrief` (a class-stop brief is
// posted on it); `classRulings` (surface → the time of the PM's newest `**Class ruled**`).
//
// The kickoff (preflight.ts) is part of `plan` for a project with no go, or a paused one. `run`
// (preflight.ts RunFacts) feeds readout. Which `lib/` files production imports is read from the
// code, and which merges were undone from main: neither is a fact.
//
// `--for-pr [CUL-NNN …]` breaks every issue id but the ones listed, so the output can be
// pasted into a PR body without its merge closing them (status.ts, prSafe).

import * as fs from 'node:fs';

import { asksFor, renderBoard, unrecorded, validateBoard, type BoardGo, type BoardShape } from './board.ts';
import { allowlistKeysFromCode, factsOnMain, productionLibFromCode } from './codeFacts.ts';
import { checkFacts, createdHere, everyLaunch, nameKey, rowOf, type Checked, type Facts } from './facts.ts';
import { findingsLine, heldRows, unreadSurfaces } from './findingsCap.ts';
import { goState, isFresh, isHeldByPause, isPaused, LOOK_AGAIN_MIN, lookAhead, morningOf, nextAt, notLanded, pausesOf, startsNow, type GoState, type Look, type Pauses, type Starts } from './go.ts';
import { offerBlock, projectKey, readOffer, type ProjectRef } from './offer.ts';
import { aliasOf, parsePage, slugOf } from './page.ts';
import { askedAfter, findPrompts, promptLine, unread, type Since } from './permission.ts';
import { launchesOf, planDispatch, type Plan, type PlanInput, type ProjectInput } from './plan.ts';
import { kickoff, readout, renderKickoff, whyNoOffer, type Kickoff } from './preflight.ts';
import { cyclesFrom, holdsFromPlan, localTime, nextFromPlan, nextFromQueued, renderProgress, scopeFromIssues, scopeFromPlan, scopeLine, sinceOf, unitsFromIssues, unitsFromPlan, type ProjectIssue } from './progress.ts';
import { gapOf, ownSession, READ_AGAIN, readOwnRecord, utc, type SessionRecord } from './record.ts';
import { LIVE_HARM } from './sort.ts';
import { waveLines } from './wave.ts';
import { checksOf, CI_WAIT_CHECK_IN_MIN, findStalls, movesOf, rowLabel, type Stall, type StallInput } from './stall.ts';
import { checkInFrom, closingLine, closingLines, due, memoryCheck, parseLaunchLines, prSafe, runPosts, titleOf, validateStatusUpdate, type Closing, type Post } from './status.ts';
import { asksForList } from './typed.ts';
import { PUBLIC_BUILD_SHIPPED } from '../steward/selfMerge.ts';
import { PROJECT as LOOSE_ENDS } from '../sweep/prompt.ts';

// What `load` adds to the facts: this session's record, the machine's clock, and where the
// project stands by every word the PM typed (go.ts).
type Loaded = Omit<Checked, 'project' | 'others'> &
  Pick<PlanInput, 'project' | 'others' | 'go' | 'picks' | 'tried' | 'triedFirst' | 'out' | 'rollbacks' | 'allowlistKeys' | 'productionLib'> & {
    clock: string;
    ref: ProjectRef;
    slugs: string[];
    self?: string;
    record?: SessionRecord;
    runs: Post[];
    state: GoState;
    unread: string[]; // facts nobody can read: nothing starts over one
    said: string[]; // facts nobody gave, which hold nothing
  };

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

const RULES = '.claude/commands/dispatch.md';
const takeIn = (newer: string[]) =>
  `dispatch as it is on main now, newer than this chat's copy (${newer[0]}${newer.length > 1 ? ` and ${newer.length - 1} more` : ''}). Take it in: \`git merge --no-edit origin/main\`${newer.includes(RULES) ? `, then read what that changed in these rules: \`git diff ORIG_HEAD HEAD -- ${RULES}\`` : ''}. Then run this again`;

// `fetch`: `plan` and `progress` ask main what it says now; the checks that follow in the same turn
// read what that fetch brought.
function load(file: string, fetch = false): Loaded {
  const given = JSON.parse(fs.readFileSync(file, 'utf8')) as Facts;
  const page = (p: ProjectInput & { descriptionFile?: string }): ProjectInput => ({
    ...p,
    description: p.description ?? (p.descriptionFile ? fs.readFileSync(p.descriptionFile, 'utf8') : fail(`no description for ${p.name}`)),
  });
  const project = page(given.project);
  const others = (given.others ?? []).map(page);
  const mine = parsePage(project.description);
  const ref: ProjectRef = { name: project.name, alias: aliasOf(project.name, mine), url: project.url };
  const named = others.map((p) => ({ name: p.name, alias: aliasOf(p.name, parsePage(p.description)) }));
  const names = new Map([...named, ref].flatMap((p) => [[nameKey(p.name), p.alias], [nameKey(p.alias), p.alias]] as [string, string][]));
  const slugs = [...new Set([slugOf(ref.alias), slugOf(project.name)])];
  const rows = mine.rows.filter((r) => r.id);

  const testing = !!process.env.DISPATCH_CLOCK;
  const clock = process.env.DISPATCH_CLOCK ?? new Date().toISOString();
  const record = readOwnRecord(process.env);
  const { facts, unread, said } = checkFacts(given, clock);
  const self = ownSession(process.env) ?? facts.dispatcher;
  const runs = runPosts(facts.posts);
  const all = everyLaunch({ given: facts.launches, posts: runs, created: record?.created ?? [], project: { ...ref, slugs }, names, issues: rows.flatMap((r) => r.issues), claims: facts.claims, prs: facts.prs, now: clock });
  const asks = fetch && !testing;
  const main = factsOnMain({ fetch: asks });
  if (!main.rollbacks) unread.push('which merges were undone on main (`git fetch origin main` failed here, or scripts/steward/rollbacks.json is not on it)');
  if (main.publicBuild === undefined) unread.push('whether the first public build has shipped, which ends every go (`PUBLIC_BUILD_SHIPPED`, in scripts/steward/selfMerge.ts on main)');
  if (asks && !main.newer) unread.push('whether main has a newer dispatch than this chat\'s copy (`git diff HEAD...origin/main` failed here)');
  if (main.newer?.length) unread.push(takeIn(main.newer));

  const lastLaunch = (name: string) => {
    const row = rows.find((r) => r.id === name);
    return (row ? launchesOf(all.launches, ref.alias, row, mine) : all.launches.filter((l) => l.issue === name).sort((a, b) => ms(b.at) - ms(a.at)))[0];
  };
  const onPath = (id: string) => id.split(' + ').some((part) => mine.doneMeans?.includes(part));
  const state = goState({
    project: ref, rows: rows.map((r) => ({ id: r.id, issues: r.issues, what: r.what, offPath: !onPath(r.id) })), now: clock, self, record, posts: facts.posts, sessions: facts.sessions, lastLaunch,
    known: { others: named.flatMap((p) => [p.name, p.alias]), sweep: nameKey(project.name) === nameKey(LOOSE_ENDS) },
    heard: facts.heard, picked: facts.picked, publicBuild: main.publicBuild ?? PUBLIC_BUILD_SHIPPED, renewed: main.renewed,
  });
  // A launch only an older update holds is one the row would be started beside.
  const from = state.since && (state.go?.listedAt ?? state.since);
  if (from && facts.updatesSince !== 'all' && !(ms(facts.updatesSince) <= ms(from))) unread.push(`the project's run updates back to ${from}, where ${state.go ? 'this go' : 'the oldest pick'} begins (in \`updatesSince\`, the time they were read back to, or "all")`);
  // With neither, that update is all there is to say what was asked for in a chat that is gone.
  if (!from && !runs.length && facts.updatesSince !== 'all') unread.push('the project\'s newest run update, which carries what the PM took out or paused before now (in `updates`, with how far back they were read in `updatesSince`, "all" where it has none)');
  // The pass over the finished core is in an update of its own, dated by Linear (wave.ts).
  const tries = facts.posts.filter((p) => /^\*\*\/dispatch core\*\*/.test(p.body.trim())).map((p) => p.at); // newest first
  return {
    ...facts, tried: tries[0], triedFirst: tries.at(-1), project, others, ref, slugs, clock, record, self, runs, state, said, rollbacks: main.rollbacks,
    allowlistKeys: allowlistKeysFromCode() ?? fail('could not read ALLOWLIST_FLAG_KEYS and ENGINE_KEYS from the code'),
    productionLib: productionLibFromCode() ?? fail('could not read supabase/functions, so nothing says which lib/ files production runs'),
    launches: all.launches,
    unread: [...unread, ...all.unread],
    // Set here and nowhere else: any of these in the facts file is dropped.
    go: state.kind === 'live' ? state.go : undefined,
    out: [...state.outs.keys()],
    picks: Object.fromEntries([...state.picks].filter(([name]) => rows.some((r) => r.id === name)).map(([name, at]) => [name, { at, fresh: isFresh(at, clock), paused: isHeldByPause(state, at) }])),
  };
}

function closingOf(f: Loaded, p: Plan): Closing {
  const s = f.state;
  // In a session the project has left, what is not about the PM's words is the newest update's.
  // So is what the facts leave out: a line nobody filled in is not a line that says none.
  const theirs = (key: string) => f.runs.map((r) => closingLine(r.body, key)).find((x) => x !== undefined) ?? '';
  const mine = s.owner.mine;
  const later = (at?: string) => (ms(at) > ms(f.clock) ? at : undefined);
  const kind = (name: string) => rowNamed(p, name)?.state.kind ?? 'none';
  return {
    dispatcher: s.owner.mine ? f.self ?? '<this session>' : s.owner.session ?? '<this session>',
    teach: rowOf(mine && f.teach !== undefined ? f.teach : theirs('Teach')),
    checkIn: mine && f.triggers ? checkInFrom(f.triggers, p.alias, f.clock, f.self) : later(utc(theirs('Check-in'))),
    go: s.pointer,
    pausedAt: isPaused(s) ? s.pausedAt : undefined,
    out: [...s.outs].filter(([name]) => kind(name) !== 'merged').map(([name, at]) => ({ name, at })),
    // One whose row is at work is used: carried on, it would start the row again once that ends. The
    // title goes with it, since the page may give the number to other work.
    queued: [...s.picks].filter(([name]) => kind(name) === 'none').map(([name, at]) => {
      const what = titleOf(rowNamed(p, name)?.what ?? '');
      return { name, at, ...(what ? { what } : {}) };
    }),
    readTo: s.readTo,
  };
}

const prs = (xs: string[]) => xs.map((r) => `PR-${r}`).join(', ');
const rowNamed = (p: Plan, name: string) => p.verdicts.find((v) => v.row && v.row === name);
const isClosed = (state?: string) => /^(?:Done|Canceled|Duplicate)$/.test(state ?? '');

// An issue the PM named that is no row here. What stands in its way is read as a row's is, and
// `plan --row` reads the rest. What stops the go does not hold a live harm (step 7b).
function issueStart(f: Loaded, pauses: Pauses, id: string): string {
  const fact = f.issues[id];
  if (!fact) return 'has no row here, and its state was not read: add it to `issues`';
  if (isClosed(fact.state)) return `is ${fact.state}, so nothing starts for it`;
  const claim = f.claims.find((c) => c.issue === id && !c.released);
  if (claim) return `is claimed on ${claim.branch} since ${claim.at}: read that session before anything starts`;
  const { now, night } = startsNow({ launch: [id], state: f.state, pauses: fact.labels?.includes(LIVE_HARM) ? { ...pauses, stop: [] } : pauses, now: f.clock });
  return now.length ? 'has no row here: `plan --row`, then step 7b, once a slot is free' : `has no row here, and waits for ${night.length ? 'the morning' : 'the lines above'}`;
}

// Where no go can count, nobody is told to type one.
const noGo = (f: Loaded) => f.state.kind === 'blind' || f.state.kind === 'ended' || !projectKey(f.ref.url);

// What a shortening left out of this chat's rules and nobody has read since. The part that is gone
// says who may merge, what a go covers and what is posted, and the chat goes on as if it had it.
function readAgain(f: Loaded): string[] {
  const { shown } = f.record ?? {};
  if (shown === undefined || !f.state.owner.mine) return [];
  const files = ['dispatch.md', ...(nameKey(f.project.name) === nameKey(LOOSE_ENDS) ? ['sweep.md'] : [])];
  const gaps = files.flatMap((name) => gapOf(shown, name, fs.readFileSync(new URL(`../../.claude/commands/${name}`, import.meta.url), 'utf8')));
  return gaps.length ? [`Read again: ${READ_AGAIN(gaps)}`] : [];
}
// So no note is printed to send before they are back (CUL-3703): one went out first in 12 of 77.
const WITHHELD = 'its note is printed once the rules are read (Read again, above)';

// The go, first in the output: what it covers, what stops it, and what starts now.
// `wave`: the same of the fixes with no row that follow the core (wave.ts).
type Section = { lines: string[]; pauses: Pauses; starts: Starts; wave: Starts };
function goSection(f: Loaded, p: Plan): Section {
  const s = f.state;
  const lines: string[] = [];
  const say = (...xs: string[]) => void lines.push(...xs);
  const pauses = pausesOf({
    now: f.clock, state: s, plan: { ...p, unread: [...f.unread, ...p.unread] }, mainRuns: f.mainRuns,
    launches: f.launches, sessions: f.sessions, prs: f.prs, wakes: f.wakes, needsAction: f.needsAction, titles: f.titles,
    meters: f.record?.meters, metersAt: f.record?.metersAt, noGo: noGo(f),
  });
  if (s.kind === 'live')
    say(`One go: typed ${s.go!.at} in ${s.go!.session}, covering ${s.go!.rows.length} row${s.go!.rows.length === 1 ? '' : 's'}`);
  else if (s.kind === 'unread')
    say('One go: found, not checked yet. Make these reads, then run plan again; nothing starts under it before that:', ...s.reads.map((r) => ` ${r}`));
  else if (s.kind === 'ended') say("One go: ended with the first public build, so every row needs the PM's pick until they say otherwise.");
  else if (s.kind === 'blind') say("One go: this session's own record was not read, so none can be found or offered here. Every row needs a typed pick; tell the PM.");
  else say(`One go: none${s.why ? ` (${s.why})` : ''}`);
  if (s.took.length) say('Taken from what the PM typed (say so to them):', ...s.took.map((x) => ` ${x}`));
  if (s.open.length) say(`Not settled, so ${s.open.some((x) => pauses.read.includes(x)) ? 'nothing starts, and ' : ''}no offer and no update goes out before it is:`, ...s.open.map((x) => ` ${x}`));
  if (!s.owner.mine) {
    const { session, at } = s.owner;
    lines.unshift(
      `Moved: ${session ?? 'another session'} runs this project now${at ? ` (its update of ${at})` : ''}. Start nothing here and write no Board. Pass on what woke you. A go or a pause typed here counts: post the update printed below when one is due. An "apply" or a "merge" typed here does nothing: tell the PM at once to type it in ${session ?? 'that session'}. "take over" typed here brings the project back.`,
      ...(s.owner.unread ? [` Not read: ${s.owner.unread}`] : []),
    );
    return { lines, pauses, starts: { now: [], held: [], night: [] }, wave: { now: [], held: [], night: [] } };
  }
  if (pauses.paused) say(` Paused: ${pauses.paused}`);
  say(...pauses.stop.map((x) => ` Paused: ${x}`), ...pauses.read.filter((x) => !s.open.includes(x)).map((x) => ` Not read, so nothing starts yet: ${x}`), ...pauses.note.map((x) => ` Note: ${x}`), ...s.notes.map((x) => ` Note: ${x}`));
  if (f.said.length) say(` Not given, and it holds nothing: ${f.said.map((k) => `\`${k}\``).join(', ')}`);

  const starts = startsNow({ launch: p.launch, state: s, pauses, now: f.clock });
  // The go covers the wave (PM, 2026-12-28), so its fixes start as its rows do, and with none they are only named.
  const wave = startsNow({ launch: f.go ? p.waveStart : [], state: s, pauses, now: f.clock });
  if (p.wave) say(...waveLines(p.wave, p.alias, { start: wave.now, noGo: !f.go, later: wave.held.length ? 'the lines above to clear' : wave.night.length ? 'the morning (10 PM to 7 AM)' : undefined }));
  const named = (xs: string[]) => xs.map((r) => `PR-${r}${s.picks.has(r) ? ' (picked)' : ''}`).join(', ');
  if (starts.now.length) {
    say(`Start now, no word needed: ${named(starts.now)}`);
    for (const r of starts.now) say(...rowLines(p, r));
  } else if (s.since) say('Start now: none');
  if (starts.held.length) say(`Ready, and held by the lines above: ${named(starts.held)}`);
  if (starts.night.length) say(`Ready, held for the night (10 PM to 7 AM): ${named(starts.night)}`);
  const full = fullSlots(f, p);
  if (full.length) say(`Ready, and waiting for a free slot: ${named(full)}`);
  for (const r of s.picks.keys()) {
    const v = rowNamed(p, r);
    if (!v) say(` ${r} (picked) ${issueStart(f, pauses, r)}`);
    else if (v.state.kind === 'merged') say(` PR-${r} (picked) has merged as #${v.state.pr}, so nothing starts for it`);
    else if (v.state.kind !== 'none') say(` PR-${r} (picked) is at work already (${v.reasons[0]}), so the pick starts nothing more`);
    else if (![...p.launch, ...full].includes(r) && !p.goHeld.some((h) => h.row === r)) say(` PR-${r} (picked) waits: ${v.reasons.join('; ') || 'for a free slot'}`);
  }
  const held = (by: 'you' | 'dispatch') => p.goHeld.filter((h) => h.by === by).map((h) => ` PR-${h.row} — ${h.why}`);
  const mend = [...p.settle.map((x) => ` ${x.row ? `PR-${x.row} — ` : ''}${x.what}`), ...held('dispatch')];
  if (mend.length) say('Yours to put right, with no word from the PM (then run plan again):', ...mend);
  if (f.go && held('you').length) say('Covered by no go yet, or needing one more word from the PM ("go <row>"):', ...held('you'));
  const out = p.goHeld.filter((h) => h.by === 'out').map((h) => h.row);
  if (out.length) say(`Left out: ${prs(out)} ("go ${out[0].split(' + ')[0]}" starts one)`);
  const going = [...s.outs.keys()].filter((r) => /^(?:running|open|parked)$/.test(rowNamed(p, r)?.state.kind ?? ''));
  if (going.length) say(`Left out after they had started, so they go on unless the PM stops them there, and start no second time: ${prs(going)}`);
  return { lines, pauses, starts, wave };
}

// The rows a go or a pick would start if a slot were free.
const fullSlots = (f: Loaded, p: Plan) => p.overCap.filter((r) => (f.go || f.state.picks.has(r)) && !p.goHeld.some((h) => h.row === r));

// What the stalled-child check cannot do without: runs without the sha they were read on cannot be
// noted once per head, and a missing wake list would make every child that waits on the PM look
// unheld (a fresh dispatcher re-reads the wakes from its predecessor's transcript).
function noStallFacts(f: Loaded): string | undefined {
  const noSha = Object.keys(f.checkRuns ?? {}).filter((n) => !f.headShas?.[n]);
  if (noSha.length) return `checkRuns without headShas for #${noSha.join(', #')}: read both in the same moment`;
  return f.checkRuns && !f.wakes ? 'checkRuns without wakes: list every /dispatch wake received (an empty list if none)' : undefined;
}
// CUL-1623: a child idle on a green, mergeable PR never wakes on its own. Its checks are read here
// from the raw runs, never judged by hand (one passed run is not a green PR).
const childFacts = (f: Loaded, p: Plan): StallInput => ({
  now: f.now,
  alias: p.alias,
  launches: f.launches,
  prs: f.prs.map((pr) => ({ ...pr, headSha: f.headShas?.[pr.number], checks: f.checkRuns?.[pr.number] ? checksOf(f.checkRuns[pr.number], pr.files) : undefined })),
  sessions: f.sessions,
  parked: p.parked.map((x) => x.pr),
  wakes: f.wakes ?? [],
  notes: f.notes ?? [],
  overCap: heldRows(p.findingsByRow),
});
const stallsOf = (f: Loaded, p: Plan): Stall[] | undefined => (!f.checkRuns || !f.wakes || noStallFacts(f) ? undefined : findStalls(childFacts(f, p)));

// The next time somebody must look, since what ends outside this project wakes nobody (go.ts).
// `starts`: the update's own, which starts nothing itself.
function lookOf(f: Loaded, p: Plan, section: Section, starts?: { at: string; why: string }): Look | undefined {
  const s = f.state;
  const own = f.launches.filter((l) => l.project === p.alias);
  const isOwn = (session: string) => own.some((l) => l.session === session);
  const heard = [...own, ...(f.wakes ?? []).filter((w) => isOwn(w.session))].map((x) => x.at).sort((a, b) => ms(b) - ms(a))[0];
  const atWork = Object.entries(f.sessions).some(([id, b]) => b === 'working' && isOwn(id));
  const stalls = stallsOf(f, p) ?? [];
  const waits = (name: string) => (rowNamed(p, name) ? rowNamed(p, name)!.state.kind === 'none' : !!f.issues[name] && !isClosed(f.issues[name].state));
  return lookAhead({
    now: f.clock,
    minute: morningOf(p.alias, f.launches.map((l) => l.project)),
    starts: starts ?? (section.starts.now.length + section.wave.now.length ? { at: after(f.clock, LOOK_AGAIN_MIN), why: 'in case a session started now says nothing' } : undefined),
    quiet: atWork ? heard : undefined,
    checks: stalls.some((x) => x.kind === 'ci-wait'),
    // One sent its note is looked at once more: it says nothing here when all that is left is the PM's.
    // With no list of those sent, each look would print the note again, and book the next.
    note: stalls.flatMap((x) => x.at ?? (x.note && f.notes ? after(f.clock, CI_WAIT_CHECK_IN_MIN) : [])).sort((a, b) => ms(a) - ms(b))[0],
    // Main going green starts only what main alone holds: not what a pause does, or a stop on the PM.
    brokeAt: section.pauses.passes && [...section.starts.held, ...section.wave.held].some((r) => !isHeldByPause(s, s.picks.get(r))) ? section.pauses.brokeAt : undefined,
    // A row an earlier go covers is ready, and no row of the newest one. One at work may end with
    // nothing on a day no update runs, and only a look starts it again.
    left: [...section.starts.night, ...section.starts.held, ...section.wave.night, ...section.wave.held].some((r) => !isHeldByPause(s, s.picks.get(r))) || (s.kind === 'live' && !isPaused(s) && (atWork || s.go!.rows.some((r) => rowNamed(p, r.row) && waits(r.row) && !s.outs.has(r.row)))) || [...s.picks].some(([name, at]) => waits(name) && !isHeldByPause(s, at)),
    night: section.starts.night.length + section.wave.night.length > 0,
    booked: f.triggers && checkInFrom(f.triggers, p.alias, f.clock, f.self),
    update: f.triggers && checkInFrom(f.triggers, p.alias, f.clock, f.self, 'progress'),
  });
}
const after = (from: string, min: number) => new Date(ms(from) + min * 60_000).toISOString();
function lookLines(f: Loaded, p: Plan, look?: Look): string[] {
  if (!look) return [];
  if (look.booked) return [`Next look: ${localTime(look.at)}, booked already (${look.why})`];
  return [`Arm one check-in: send_later · at ${look.at} (${localTime(look.at)}) · message "/dispatch wake · ${p.alias} · check-in" · ${look.why}${f.triggers ? '' : ' (`triggers` was not given: only if none is armed)'}`];
}

// What a session of this project asks once its row has merged, when no line about the row is left.
function laterOf(f: Loaded, p: Plan) {
  const going = new Set(notLanded(p.alias, f, p));
  return askedAfter({ launches: f.launches.filter((l) => l.project === p.alias && !going.has(l)), sessions: f.sessions, needsAction: f.needsAction ?? {}, titles: f.titles, since: sinceThen(f) });
}
// The merges and the database changes that are done, whatever a session still says it waits for.
// A number an open pull request adds too is not known to be done: two can share one until the later renumbers.
const numbersOf = (files: string[]) => files.flatMap((x) => /(?:^|\/)(\d{3})_/.exec(x)?.[1] ?? []);
const sinceThen = (f: Loaded): Since => {
  const openPrs = f.prs.filter((x) => x.state === 'open');
  const coming = numbersOf(openPrs.flatMap((x) => (x.files ?? []).filter((y) => y.startsWith('supabase/migrations/'))));
  return { merged: f.prs.filter((x) => x.state === 'merged').map((x) => x.number), applied: openPrs.some((x) => !x.files) ? [] : numbersOf(f.mainMigrations).filter((n) => !coming.includes(n)) };
};

// This project's merges since the last update, or in the last day, that do not say who approved them.
function unrecordedLines(f: Loaded, p: Plan, short: boolean): string[] {
  const own = f.launches.filter((l) => l.project === p.alias);
  const from = Math.min(ms(f.clock) - 24 * 3600_000, ms(f.runs[0]?.at) || Infinity);
  const rows = p.verdicts.flatMap((v) => (v.state.kind === 'merged' ? [v.state.pr] : []));
  const merged = f.prs.filter((x) => x.state === 'merged' && ms(x.mergedAt) > from && (rows.includes(x.number) || own.some((l) => l.branch === x.headRef)));
  const { none, unread } = unrecorded(merged.map((x) => ({ number: x.number, body: x.body, head: f.headShas?.[x.number] })));
  const lines = none.flatMap((n) => {
    const l = own.find((x) => x.branch === merged.find((m) => m.number === n)!.headRef);
    const note = l && `/dispatch note · ${rowLabel(l)} · #${n} merged at ${f.headShas![n].slice(0, 7)} and its description has no Merged by line`;
    // By its own words: a note that its checks were over went out for the same commit.
    const told = f.record?.sent.some((x) => x.session === l?.session && x.message.trim() === note);
    const says = `#${n} merged and no \`Merged by:\` line says who approved it`;
    if (!l?.session || f.sessions[l.session] === 'gone' || !f.record || told) return [` - ${says}`];
    return short ? [` - ${says}; ${WITHHELD}`] : [` - ${says}: send_message to ${l.session}, once:`, `    ${note}`];
  });
  return [...lines, ...(unread.length ? [` - not read, so nobody knows who approved ${unread.map((n) => `#${n}`).join(', ')}: each one's \`body\`, and its head in \`headShas\``] : [])];
}

// What the PM is asked about the whole project: the kickoff, where there is no go, or one that only
// a new one starts again, and what the Board and the progress update both say of the go.
function kickoffOf(f: Loaded, p: Plan, { pauses, starts }: Section, adhoc = false): { k?: Kickoff; open: string[]; go: BoardGo } {
  const s = f.state;
  const paused = isPaused(s);
  // A line of the page nobody can read holds every start and not the offer, which counts those lines.
  const open = [...pauses.read.filter((x) => !x.includes('dispatch rewrites it in its closed form')), ...s.open, ...p.settle.filter((x) => x.beforeOffer).map((x) => x.what)];
  const k = !adhoc && s.owner.mine && (s.kind === 'none' || (s.kind === 'live' && (paused || pauses.offer)))
    ? kickoff(p, f.ref, { started: p.verdicts.some((v) => v.state.kind === 'merged') || f.launches.some((l) => l.project === p.alias), productionLib: f.productionLib, out: s.outs.keys() })
    : undefined;
  return { k, open, go: { live: s.kind === 'live', paused: paused ? s.pausedAt : undefined, stopped: pauses.stop.join('; '), offered: !!k && !whyNoOffer(k, p, open), settling: open.length > 0 || s.kind === 'unread', starts, noGo: noGo(f), moves: f.wakes && movesOf(childFacts(f, p)), later: laterOf(f, p).asked, laterUnread: laterOf(f, p).unread } };
}

// A paused project's list goes out once, not on every wake: this chat's last one is the same, word
// for word, and the PM has not asked for it since.
function shownLast(f: Loaded, k: Kickoff): boolean {
  const turns = f.record?.turns ?? [];
  const at = turns.findLastIndex((t) => t.who === 'session' && readOffer(t.text)?.project === projectKey(f.ref.url));
  return at >= 0 && turns[at].text.includes(offerBlock(k.offer).join('\n')) && !turns.slice(at).some((t) => t.who === 'person' && asksForList(t.text));
}

function rowLines(p: Plan, r: string): string[] {
  const v = p.verdicts.find((x) => x.row === r)!;
  const g = v.gate;
  return [
    ` PR-${r}  ${v.what}  · ${g.mode.toLowerCase()}`,
    `    ${v.onPath ? 'on the path' : 'off the path (never recommended, and on no go)'}. Asks you ≈ ${v.asks.n}: ${v.asks.parts.join(', ') || 'nothing unless it stops'}.`,
    `    ${g.line === 'plan' ? `plan-gated: ${g.planGated.join(', ')}` : 'routine'}${g.kept === 'none' ? ' · kept: none' : ` · kept: ${g.kept}`}${v.flags.length ? ` · ⚠ ${v.flags.join(' · ')}` : ''}`,
  ];
}

function plan(f: Loaded, shape: BoardShape, adhoc = false): string {
  const p = planDispatch(f);
  const lacks = noStallFacts(f);
  if (lacks) fail(lacks); // loudly, rather than guess
  const merged = new Map(
    p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => [v.row, (v.state as { pr: number }).pr] as [string, number]),
  );
  const out: string[] = [];
  const say = (s = '') => out.push(s);
  say(`/dispatch · ${p.alias} · facts as of ${f.now} (dry run: nothing is written)`);
  const again = readAgain(f);
  again.forEach((l) => say(l));
  const section = goSection(f, p);
  section.lines.forEach((l) => say(l));
  const closing = () => {
    const c = closingOf(f, p);
    const changed = [...due(f.runs[0], c), ...(f.state.carry ? ['Read to'] : [])];
    say();
    if (f.state.owner.mine) for (const l of lookLines(f, p, lookOf(f, p, section))) say(l);
    say(`Closing lines for an update (${changed.length ? `one is due now, whatever else this run did: ${changed.join(', ')} changed` : 'none is due for these alone'}):`);
    for (const l of closingLines(c)) say(`  ${l}`);
  };
  if (!f.state.owner.mine) {
    closing();
    return out.join('\n');
  }
  const { k, open, go } = kickoffOf(f, p, section, adhoc);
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
  say(`Holding rows on you: ${p.pmHolds.slice(0, 3).map((h) => `${h.text} (frees ${h.freesOutright.length}, holds ${h.rowsHeld.length})`).join('; ') || 'nothing'}${p.pmHolds.length > 3 ? ` and ${p.pmHolds.length - 3} more` : ''}`);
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
  // Where the offer below is the one ask, a second recommendation beside it would compete.
  const same = go.offered && f.state.kind === 'live' && shownLast(f, k!);
  if (same) say('Recommended: nothing while it is paused');
  else if (go.offered) say('Recommended: the offer at the end, and nothing beside it');
  else say(`Recommended (on the path): ${prs(p.recommended) || (p.page.doneMeans ? 'none' : 'none: the page has no Done means (rows): line (Unblock kind g)')}`);
  if (p.page.doneMeansUnread) say(`Done means: "${p.page.doneMeansUnread}" names no row this can read, so whatever it means is off the path (Unblock kind g)`);
  if (!p.page.shipBar) say('Ship bar: the page has no Ship bar: line, so hardening has no stated end (Unblock kind g)');
  for (const r of p.proposal) for (const l of rowLines(p, r)) say(l);
  say(`Ready but over the cap, each needing a pick: ${prs(p.overCap.filter((r) => !fullSlots(f, p).includes(r))) || 'none'}`);
  say('Held:');
  p.verdicts.forEach((v, i) => {
    if (v.row && !v.ready && v.state.kind !== 'merged') say(` PR-${v.row} — ${v.reasons.join('; ')}`);
    // A row whose number nobody can read is a row all the same, and it was on no line at all.
    else if (!v.row && p.page.rows[i].unreadable) say(` "${p.page.rows[i].cell}"${v.issue ? ` (${v.issue})` : ''} — ${v.reasons.join('; ')}`);
  });
  for (const n of p.needed) {
    const v = rowNamed(p, n.row)!;
    if (v.state.kind === 'none' && !f.state.picks.has(n.row)) say(`Off the path, and ${prs(n.by)} ${n.by.length === 1 ? 'waits' : 'wait'} for it: PR-${n.row} (${v.closed ? `${v.closed}, which is dispatch's to put right` : v.ready ? `"go ${n.row.split(' + ')[0]}" starts it` : `not ready: ${v.reasons.join('; ')}`})`);
  }
  if (p.doubled.length) say('Two sessions on one row (Needs you: which one goes on; close the other):');
  for (const d of p.doubled) say(` PR-${d.row} — ${d.sessions.join(' and ')}`);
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
  const stalls = stallsOf(f, p);
  if (!stalls) {
    say();
    say('Idle children: not read (no `checkRuns` in the facts)');
  } else {
    say();
    say(`Idle children: ${stalls.length ? '' : 'none'}`);
    for (const s of stalls) {
      if (s.kind === 'ci-wait') say(` ${s.row} #${s.pr} — idle while its checks run`);
      else if (s.kind === 'stuck') say(` ${s.row} #${s.pr} — idle: ${s.why}. Read them on GitHub: nothing here waits for them any more`);
      else if (s.kind === 'soon') say(` ${s.row} #${s.pr} — idle: ${s.why ?? 'its checks are over'}. It ${s.parked ? 'is put to the PM' : 'gets its note'} at ${utc(s.at!)}, unless its own wake comes first`);
      else if (s.kind === 'unread') say(` ${s.row} #${s.pr} — idle, and ${s.why}: add it to the facts and run plan again`);
      else if (s.heldBy) say(` ${s.row} #${s.pr} — stalled; the note is held: ${s.heldBy}`);
      else if (s.notedAt) say(` ${s.row} #${s.pr} — stalled; this head was noted at ${s.notedAt}, so nothing is sent again`);
      else if (again.length) say(` ${s.row} #${s.pr} — stalled; ${WITHHELD}`);
      else {
        say(` ${s.row} #${s.pr} — stalled: send_message to ${s.session}${f.notes ? '' : ' (no `notes` in the facts: only if none went out for this head)'}:`);
        say(`    ${s.note}`);
      }
    }
  }
  // CUL-2903: a child on a permission dialog can send nothing, so this read is its only voice.
  say();
  if (!f.needsAction) say('Permission prompts (Needs you): not read; add needsAction from get_session for every launched child');
  else {
    const prompts = findPrompts({ alias: p.alias, launches: f.launches, sessions: f.sessions, needsAction: f.needsAction, titles: f.titles, applies: Object.fromEntries(p.verdicts.flatMap((v) => (v.applies ? [[`PR-${v.row}`, v.applies]] : []))), since: sinceThen(f), wakes: f.wakes ?? [] });
    const missing = unread({ alias: p.alias, launches: notLanded(p.alias, f, p), sessions: f.sessions, needsAction: f.needsAction });
    say(`Permission prompts (Needs you): ${prompts.length || missing.length ? '' : 'none'}`);
    for (const x of prompts) say(` ${promptLine(x)}`);
    if (missing.length) say(` not read for ${missing.join(', ')}: add each to needsAction from get_session`);
    const later = laterOf(f, p);
    if (later.asked.length) say('Asked after its row merged (Needs you):');
    if (later.unread.length) say(`Not read, so nobody knows whether they ask something after their row merged: ${later.unread.join(', ')} (get_session, into \`sessions\`, \`needsAction\` and \`titles\`)`);
    for (const x of later.asked) say(` ${x.row} — "${x.asks}" in "${x.title}" (${x.session})`);
  }
  say();
  const silent = unrecordedLines(f, p, again.length > 0);
  if (!f.branches) say('Memory against GitHub: not compared (no `branches` in the facts)');
  else {
    const d = memoryCheck({ slugs: f.slugs, updates: f.runs.map((r) => r.body), branches: f.branches, prs: f.prs, mergedRows: merged, now: f.now, since: f.updatesSince === 'all' ? f.runs.at(-1)?.at ?? f.now : f.updatesSince ?? after(f.now, -14 * 24 * 60) });
    say(`Memory against GitHub: ${d.length || silent.length ? '' : 'agrees'}`);
    for (const x of d) say(` - ${x}`);
  }
  silent.forEach((l) => say(l));
  closing();
  say();
  const board = renderBoard({ plan: p, now: f.now, shape, unblock: f.unblock, index: f.index, go });
  const errs = validateBoard(board, { now: f.clock, merged: new Set(merged.keys()), rows: new Set(p.verdicts.map((v) => v.row)) });
  say(`Board (${shape}; ${errs.length ? `REFUSED: ${errs.join('; ')}` : 'parses'}):`);
  say(board);
  if (k) {
    say(same ? 'Its list is the one this chat showed last, so print no list: one line, that it is paused and what starts it again.' : renderKickoff(k, p, open));
    say();
  }
  return out.join('\n');
}

// The progress update (CUL-1624). It reads `wakes` (above) and two more facts:
// `progressSince` (when the block was last shown) and, for a project with
// no run-order table, `projectIssues` (every issue: id, state type, milestone, labels,
// parent).
type ProgressFacts = Loaded & { progressSince?: string; projectIssues?: ProjectIssue[] };

// `next`: what is still to read and the look this update books, printed after it and in no update.
function progress(f: ProgressFacts): { alias: string; text: string; next: string[] } {
  const p = planDispatch(f);
  const { owner } = f.state;
  // This chat's old morning routine outlives the project's move to another one.
  if (!owner.mine) {
    const who = owner.session ?? 'another session';
    const text = [`Moved: ${who} runs this project now. Post nothing here.`, owner.unread ? `Not read: ${owner.unread}. Make that read, then run progress again.` : `This chat's "/dispatch progress · ${p.alias}" routine is retired: name it to the PM, whose word turns it off.`];
    return { alias: p.alias, text: text.join('\n'), next: [] };
  }
  const own = f.launches.filter((l) => l.project === p.alias);
  const table = p.verdicts.some((v) => v.row);
  const queued = [...f.state.picks.keys()];
  const section = goSection(f, p);
  const { k, open, go } = kickoffOf(f, p, section);
  const units = table ? unitsFromPlan(p, f.prs) : unitsFromIssues(f.projectIssues ?? [], own, f.prs, queued);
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
    next: table ? nextFromPlan(p, go) : nextFromQueued(queued),
    holds: table
      ? holdsFromPlan(p, asksFor(p, go), go.moves)
      : (f.projectIssues ?? []).filter((i) => i.labels?.includes('Waiting on PM') && !['completed', 'canceled', 'duplicate'].includes(i.stateType)).map((i) => ({ text: `${i.id} (Waiting on PM)` })),
    index: f.index,
    slots: p.slots + flying,
    scope: table
      ? scopeFromPlan(p, Object.fromEntries(Object.entries(f.issues).map(([k, i]) => [k, i.createdAt])), f.now)
      : scopeFromIssues(f.projectIssues ?? [], f.now),
  });
  // With no go the PM is asked for one, or for a pick, unless something holds that back, which is dispatch's to do.
  const held = asksFor(p, { ...go, settling: false, offered: !!k && !whyNoOffer(k, p) }).length > 0;
  const holds = held && !isPaused(f.state) ? [...new Set(open)] : [];
  const { reads, unread, why } = leftToDo(f, p, section, holds);
  // Every project's update runs at 07:45, so what it leaves is done at a minute of the project's own.
  const own8 = nextAt(morningOf(p.alias, f.launches.map((l) => l.project), true), f.clock);
  const starts = why ? { at: ms(own8) - ms(f.clock) <= 60 * 60_000 ? own8 : after(f.clock, 5), why } : undefined;
  return { alias: p.alias, text, next: [...readAgain(f), ...reads, ...unread, ...lookLines(f, p, lookOf(f, p, section, starts))] };
}

// The update starts nothing, writes nothing on the page and sends no session a note. What any of
// that would move now gets a look the same morning: the next update would only find it again.
function leftToDo(f: Loaded, p: Plan, { pauses, starts }: Section, holds: string[]): { reads: string[]; unread: string[]; why?: string } {
  const s = f.state;
  const asked = (s.kind === 'live' && !isPaused(s)) || [...s.picks.values()].some((at) => !isHeldByPause(s, at));
  const toMend = new Set(p.settle.map((x) => x.what));
  const missing = asked ? pauses.read : holds.filter((x) => !toMend.has(x));
  const read = stallsOf(f, p);
  const stalls = read ?? [];
  const idle = stalls.filter((x) => x.note).map((x) => x.row);
  // Of a pull request of this project's own, what nobody read says whose move it is, the PM's included.
  const mine = f.prs.filter((x) => x.state === 'open' && f.launches.some((l) => l.project === p.alias && l.branch === x.headRef)).map((x) => x.number);
  const noHead = [...new Set([...mine, ...Object.keys(f.checkRuns ?? {}).map(Number)])].filter((n) => !f.headShas?.[n]);
  const named = (ns: number[]) => ns.map((n) => `#${n}`).join(', ');
  const lacks = [f.checkRuns ? '' : '`checkRuns`', noHead.length ? `\`headShas\` of ${named(noHead)}` : '', f.wakes ? '' : '`wakes`'].filter(Boolean);
  const idles = [
    ...(mine.length && !read ? [`Not read, so nobody knows whose move ${named(mine)} is: ${lacks.join('; ')}`] : []),
    ...stalls.flatMap((x) => (x.kind === 'unread' ? `Not read, so nobody knows what it waits for: ${x.row} #${x.pr} sits idle, and ${x.why}` : [])),
    ...(idle.length && !f.notes ? ['Not read, so a note may go out twice: the ones already sent (`notes`)'] : []),
  ];
  const mend = asked ? p.settle.length > 0 || p.goHeld.some((h) => h.by === 'dispatch') : holds.length > 0;
  return {
    reads: s.kind === 'unread' ? ['A go is found and not checked yet. Make these reads, then run progress again:', ...s.reads.map((r) => ` ${r}`)] : [],
    unread: [...missing.map((x) => `Not read, so nothing starts yet: ${x}`), ...idles],
    why:
      s.kind === 'unread' ? 'a go is found and not checked yet'
      : missing.length ? 'nothing starts before the lines above are read'
      : idles.length ? 'the lines above were not read'
      : starts.now.length ? `${prs(starts.now)} can start, and this update starts nothing`
      : idle.length ? `${idle.join(', ')} sits idle and gets its note`
      : mend ? 'dispatch has lines to put right'
      : undefined,
  };
}

const [cmd, a, b, ...rest] = process.argv.slice(2);
const flags = [a, b, ...rest];
// The digest is the default Board (D4, CUL-1622): the PM reads the digests, not a table.
const shape: BoardShape = flags.includes('--board') ? (flags[flags.indexOf('--board') + 1] as BoardShape) || 'digest' : 'digest';
if (cmd === 'plan' && a) {
  const text = plan(load(a, true), shape, flags.includes('--row'));
  const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
  console.log(flags.includes('--for-pr') ? prSafe(text, keep) : text);
} else if (cmd === 'check-update' && a && b) {
  const f = load(b);
  const p = planDispatch(f);
  // A session started here since the updates in the facts begin, which none of them lists yet.
  const listed = new Set(f.runs.flatMap((r) => parseLaunchLines(r.body)).map((l) => l.session));
  const oldest = f.runs.at(-1)?.at;
  const started = (f.record?.created ?? []).filter((c) => createdHere(c, f.slugs) && !listed.has(c.session) && !(ms(c.at) < ms(oldest)));
  const errs = validateStatusUpdate(fs.readFileSync(a, 'utf8'), { now: f.clock, closing: closingOf(f, p), open: f.state.open, started, known: f.record && [...f.record.created.map((c) => c.session), ...f.launches.flatMap((l) => l.session ?? [])] });
  console.log(errs.length ? `REFUSED:\n${errs.map((e) => ` - ${e}`).join('\n')}` : 'OK');
  process.exit(errs.length ? 1 : 0);
} else if (cmd === 'check-board' && a && b) {
  const f = load(b);
  const p = planDispatch(f);
  const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
  const errs = validateBoard(fs.readFileSync(a, 'utf8'), { now: f.clock, merged, rows: new Set(p.verdicts.map((v) => v.row)) });
  console.log(errs.length ? `REFUSED:\n${errs.map((e) => ` - ${e}`).join('\n')}` : 'OK');
  process.exit(errs.length ? 1 : 0);
} else if (cmd === 'progress' && a) {
  const f = load(a, true) as ProgressFacts;
  const { text, next } = progress(f);
  const keep = flags.includes('--for-pr') ? flags.slice(flags.indexOf('--for-pr') + 1).filter((x) => /^CUL-\d+$/.test(x)) : [];
  console.log(flags.includes('--for-pr') ? prSafe(text, keep) : [text, ...(next.length ? ['', ...next] : [])].join('\n'));
} else if (cmd === 'readout' && a) {
  const f = load(a);
  console.log(readout(planDispatch(f), f.run ?? fail('readout needs `run` in the facts file')));
} else {
  fail('usage: cli.ts plan <facts.json> [--row] [--board digest|table] [--for-pr] | check-update <update.md> <facts.json> | check-board <board.md> <facts.json> | progress <facts.json> [--for-pr] | readout <facts.json>');
}
