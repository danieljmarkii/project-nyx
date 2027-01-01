// /dispatch's deterministic half (CUL-1615, D4 of the CUL-1606 retro): which rows are
// ready and which held (with the reason in words), the repo-wide slot arithmetic and
// its three sub-limits, the reservation map, the gate predicate, the rank, and the holds
// on the PM. `.claude/commands/dispatch.md` steps 0–4 and 5's predicate, as a function.
//
// WHY A SCRIPT. The retro measured a dispatcher following the same rules as prose: merged
// rows back on the `Auto:` line, launches never recorded, 15 of 16 timestamps composed, a
// malformed Board row. Rules written as prose fire approximately never (law L2); a rule in
// a tested function fires every time. Judgment stays with the dispatcher and comes in as
// data: a comment's hold (`IssueFact.waits`), the Unblock lines that read text.
//
// Pure: every fact (the pages, GitHub, Linear, the sessions, the clock) is an argument.
// The I/O shell is cli.ts; nothing here reads the network or the clock.
//
// STATED BLIND SPOTS (C-38):
//   - A PR matches a row by `PR-NN` in a title that starts with the project's alias or
//     name, by a branch `claude/<slug>-pr<nn>-…`, by a `✓` title on the page, or by the
//     row's own issue id in its title when no other row shares that issue. Anything else
//     is unmatched, never guessed. A PR closed without merging holds its row only when it was
//     closed after the go's list was printed, or after the pick was typed.
//   - Files are what the caller passes: a PR's files list (GitHub caps it), a row's
//     Hotspot line. A row that edits a shared file its note never names is invisible here.
//   - Other projects' rows count only through their launches and their open PRs; their
//     pages are read only to find a parked PR's gate and a running row's Hotspot files.
//   - A fact nobody read is never "nothing there" (CUL-3367): facts.ts and `unread` here name
//     it and nothing starts, or it holds its row. A page rule in no form rules.ts reads is one
//     of them. A fact read WRONG (a session called `gone` that works) is believed.

import { findAlarms, type Alarm, type FollowUpFact, type Root } from './alarms.ts';
import { classStops, findingsPerRow, hasSafetyLabel, type RowFindings } from './findingsCap.ts';
import { endOf, goFor, ROLLED_BACK, whyNotAgain, whyNotCovered, type Go } from './go.ts';
import { aliasOf, normRow, parsePage, slugOf, type AfterItem, type Page, type PageRow, type RowId } from './page.ts';
import { noteGaps } from './ready.ts';
import { coreOf, shipHold, waveOf, type Core, type Wave } from './wave.ts';
import { isFinding, LIVE_HARM, reachesOwners, WAITING_ON_PM, liveReasons, sortFindings, type Candidate, type LiveFacts, type SortResult } from './sort.ts';
import type { Wake } from './stall.ts';
import { unlinked } from './rules.ts';
import { keptOf, pathsIn, type Kept } from '../kept/kept.ts';

export { pathsIn };

export const CAP = 6;
// The PM queue's WIP cap (CLAUDE.md § Backlog Protocol), counted on what the PM can act on
// now (D4 of CUL-2854, CUL-2877): a round for a track that has not started is not.
export const PM_QUEUE_CAP = 30;
export const PARKED_UNTIL_TRACK = 'Parked until its track starts';
export const SUB_LIMITS = { waitingOnPm: 3, writesProduction: 3, migrations: 1 } as const;
const DAY = 24 * 3600 * 1000;
const FORTNIGHT = 14 * DAY;

export type SessionBucket = 'working' | 'blocked' | 'review_ready' | 'completed' | 'failed' | 'gone';

export type PrFact = {
  number: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  headRef: string;
  createdAt: string;
  updatedAt?: string;
  mergedAt?: string;
  closedAt?: string;
  lastCommitAt?: string;
  files?: string[];
  mergeable?: boolean | null;
  draft?: boolean;
  body?: string | null; // a merged one's description: where the session that merged it says who approved it
};

export type IssueFact = {
  id: string;
  state: string; // Linear's state name
  labels?: string[];
  parentId?: string | null;
  blockedBy?: { id: string; open: boolean; waitingOnPm?: boolean }[];
  // A hold the dispatcher read in a comment (judgment): quoted, and it can only hold.
  waits?: string;
  createdAt?: string; // for the scope line's "added this week" and the follow-up alarm
};

export type ClaimFact = { issue: string; branch: string; at: string; released?: boolean; session?: string };

export type Launch = {
  project: string; // alias
  row: string; // '23c', or the issue id for a `--row` launch
  issue: string;
  session?: string;
  branch?: string;
  at: string;
  how?: 'picked' | 'queued' | 'auto' | 'adhoc' | 'go'; // `auto` only in updates from before CUL-3367
};

// `url`: the project's Linear link, which ties a go to it (go.ts).
export type ProjectInput = { name: string; description: string; url?: string; firstDispatch?: boolean };

export type PlanInput = {
  now: string;
  project: ProjectInput; // the one being dispatched
  others?: ProjectInput[]; // every other live project, for parked PRs and their rows
  prs: PrFact[]; // every open PR in the repo, plus PRs merged since the project started
  issues: Record<string, IssueFact>;
  claims: ClaimFact[]; // the newest `**Claimed**`/`**Released**` per issue
  branches?: string[]; // the remote's branch names: one dispatch made with nothing beside it may be a start nobody recorded
  sessions: Record<string, SessionBucket>; // `gone` when get_session finds none; absent = not read
  launches: Launch[]; // every `/dispatch run` launch line, every project, last 14 days
  rollbacks?: { pr: number; why?: string; at?: string }[]; // merges undone on main (scripts/steward/rollbacks.json), and when
  mainMigrations: string[]; // file names under supabase/migrations/ on main
  appliedMigrations?: string[]; // names applied to production (list_migrations)
  productionLib?: string[]; // the lib/ closure Edge Functions import (CLAUDE.md C-26)
  go?: Go; // the PM's one go, proven by go.ts; set by the CLI, never read from the facts file
  // The rows the PM picked by number and no launch has used up yet (go.ts), set by the CLI too.
  picks?: Record<RowId, { at: string; fresh: boolean; paused?: boolean }>;
  out?: RowId[]; // rows the PM took out, and has not named since (go.ts): the CLI's to set as well
  wakes?: Wake[]; // the children's wakes: tells a session that crashed from one that stopped
  cap?: number;
  // Every open `Waiting on PM` issue (list_issues on the label), with its labels and whether
  // its project has started (`false` only for a project in a planned or backlog state; no
  // project, or unread, is `undefined` and counts). Absent → the count is unknown, nothing
  // is held for it, and the brief says so.
  pmQueue?: QueueItem[];
  // The sort and the alarms (CUL-1872). All optional: a facts file without them plans as
  // before, and prints that the sort did not run.
  findings?: Candidate[]; // step 1's population reads, every candidate (sort.ts decides)
  appConfig?: Record<string, unknown> | null; // production `select key, value from app_config`; null = the read failed
  allowlistKeys?: string[]; // keys the code reads through the allowlist resolver (the object shape counts only for these)
  ownAccounts?: string[]; // the PM's own account ids in production: a key on for these alone reaches nobody else
  tried?: string; // when the one pass at breaking the core was posted (`**/dispatch core**`); the CLI's to set
  triedFirst?: string; // the first of them
  goLives?: Record<string, string>; // app_config key → its go-live issue
  roots?: Root[]; // issues carrying a `Forecast:` line the page or a build note names
  rowOutputs?: Record<string, LiveFacts>; // a row's issue → what its output sits behind
  lastRun?: string; // the newest `**/dispatch run**` update's time
  index?: string; // the ruling index id
  classRulings?: Record<string, string>; // class `surface` → the PM's newest `**Class ruled**` time (findingsCap.ts)
};

export type QueueItem = { id: string; labels: string[]; projectStarted?: boolean };

export type QueueCount = { actionable: number; parked: number; cap: number; over: boolean };

// The count rule (D4): a round comes off the count when it carries the parked label or its
// project has not started; the groomer puts the label back when the track gets a run order.
export function queueCount(items: QueueItem[], cap = PM_QUEUE_CAP): QueueCount {
  const ids = new Set<string>();
  const parked = new Set<string>();
  for (const i of items) {
    ids.add(i.id);
    if (i.labels.includes(PARKED_UNTIL_TRACK) || i.projectStarted === false) parked.add(i.id);
  }
  const actionable = [...ids].filter((id) => !parked.has(id)).length;
  return { actionable, parked: parked.size, cap, over: actionable > cap };
}

export type Gate = {
  mode: 'BUILD' | 'DISCOVERY';
  // Where the mode came from (CUL-3041): `declared` (the note's `Mode:` line), or the word
  // and sentence the inference read, so a misread is one line to see and one line to fix.
  modeWhy?: string;
  // Not declared, and read off one word in the note or the lane while the What names no such
  // work. 54 of 552 real rows read as research only because their note cites a spec (measured
  // 2026-12-24), so a guess is a gap in the note (ready.ts) and starts nothing by itself.
  modeGuessed: boolean;
  planGated: string[]; // why the row waits for a plan go: a migration, a fork its note names
  // Which gate line the prompt carries. `plan` waits for a typed go: a migration row (its go,
  // then its `apply`, CUL-2912), what NEEDS_A_GO reads (a server secret, sharing, a production
  // write, a step nothing can undo), or a note that names a fork in advance (`Fork: …`).
  // `routine` posts its plan and builds unless the plan holds a fork (A12, CUL-2995): a kept
  // file no longer gates; the session judges the decision, and planVerdict applies it.
  line: 'routine' | 'plan';
  kept: Kept; // the kept list's answer (scripts/kept/kept.ts), CUL-2886
  keptReasons: string[];
  privileged: string[]; // the verbs it names that reach past the repo, printed beside the row
  migration: boolean;
};

export type RowState =
  | { kind: 'merged'; pr: number }
  | { kind: 'open'; pr: number }
  | { kind: 'parked'; pr: number }
  // `onYou`: its session (named here) waits for an answer and has no PR yet.
  | { kind: 'running'; since: string; branch?: string; onYou?: string }
  | { kind: 'none' };

export type Verdict = {
  row: RowId;
  issue?: string;
  what: string;
  state: RowState;
  ready: boolean;
  reasons: string[]; // held because… (empty when ready)
  holds: Hold[];
  flags: string[];
  gate: Gate;
  rank: number; // lower first; Infinity when on no critical path
  waitsOnPmIfLaunched: boolean;
  writesProduction: boolean;
  onPath: boolean; // on the page's `Done means (rows):` line (§ The sort rule 6)
  onPm: string[]; // its own issues that carry the Waiting on PM label
  applies?: string[]; // the numbers of the migrations its open PR adds that production has not run
  before?: string; // an earlier session of an unstarted row, which ended with nothing merged
  partly?: string; // `#903, #904`: what merged of an unstarted row, each only a part of it
  closed?: string; // `CUL-9 is Done with nothing merged`, or with a part of it: nothing to start before somebody looks
  asks: Asks;
};

// "Asks you ≈ N" (§ The sort rule 4): the typed PM decisions a row will need, from the
// gate predicate. A forecast, printed so the PM sees the price before the pick.
export type Asks = { n: number; parts: string[] };

// `work` is another piece of work (`CUL-NNN merged`): it holds the row and asks the PM nothing.
export type Hold = { key: string; kind: 'ruling' | 'pm' | 'waits' | 'release' | 'ga' | 'work'; text: string };
// The issue a hold's key names: `CUL-3323 Q-3` is one of the questions on CUL-3323.
const issueOfKey = (key: string) => /^CUL-\d+/.exec(key)?.[0];

export type InFlight = {
  label: string;
  why: 'launch' | 'open-pr' | 'claim';
  issues: string[];
  branch?: string;
  waitsOnPm: boolean;
  writesProduction: boolean;
  migration: boolean;
};

// A row of the page (none for one whose number nobody can read), and what stands in its way.
// `beforeOffer`: the list the PM answers names rows by it, so none is printed before it is right.
export type Settle = { row?: RowId; what: string; beforeOffer?: true };
export type Needed = { row: RowId; by: RowId[] };

export type Reservation = { file: string; holders: string[] };
export type MigrationClash = { number: string; keeps: string; renumbers: string[] };

// `you`: a typed pick starts it. `dispatch`: the dispatcher fixes a note or reads a fact, and
// it starts with no word. `out`: the PM left it out of the go, so it is not offered again.
export type GoHeld = { row: RowId; why: string; by: 'you' | 'dispatch' | 'out' };
// One path starts both kinds of row (CUL-3367): what only the PM can settle is settled by their
// pick, and what dispatch must put right first holds a picked row exactly as a covered one.

export type Plan = {
  alias: string;
  slug: string;
  nameSlug: string; // branches written before the alias rule use the full name's slug
  page: Page;
  verdicts: Verdict[];
  inFlight: InFlight[];
  parked: { pr: number; label: string; files: string[] }[];
  slots: number;
  arithmetic: string;
  subLimits: { waitingOnPm: number; writesProduction: number; migrations: number };
  reservations: Reservation[];
  migrationNumbers: Record<string, string[]>; // number → holders (PRs and main)
  clashes: MigrationClash[];
  nextMigration: string;
  launch: RowId[]; // ready rows the PM picked, then those their go covers, up to the slots there are
  goHeld: GoHeld[]; // ready rows neither starts yet, and who can change that
  settle: Settle[]; // what dispatch puts right with no word from the PM; each still holds what it names
  needed: Needed[]; // rows off the path that a row on it waits for, which only the PM's pick starts
  proposal: RowId[]; // ready rows that need a typed pick
  overCap: RowId[];
  queue?: QueueCount; // undefined when the facts carry no pmQueue
  pmHolds: { key: string; text: string; rowsHeld: RowId[]; freesOutright: RowId[] }[];
  gateHolds: { key: string; text: string; rowsHeld: RowId[] }[];
  recommended: RowId[]; // the proposal, on-path rows only (D1 rule 4)
  unread: string[]; // facts every start depends on and nobody read, each with the read that settles it
  doubled: { row: RowId; sessions: string[] }[]; // a row two live sessions are building
  sort?: SortResult;
  core: Core;
  wave?: Wave; // undefined when the facts carry no findings
  waveStart: string[]; // its fixes the slots allow now, most serious first
  alarms: Alarm[];
  alarmHeld: Record<string, string>; // a door-3 candidate the alarms hold → why
  findingsByRow: RowFindings[]; // CUL-2992: the per-row findings cap
};

// ---------------------------------------------------------------------------------
// The gate predicate (dispatch.md step 5, D2 and F7). One reading, used at proposal
// and again at launch.

// The verb scan (CUL-1508). It held `auto` rows from September to December 2026, when a word on
// a page was the only thing between it and production. Hooks and the merge gate hold those
// actions now, and over 552 real rows the scan was all that held 87, on words like "token" and
// "merge" (measured 2026-12-24), so it only prints what it read. What must stop is below, and
// held 11 of those rows beside the 61 database changes.
const PRIVILEGED = /\b(apply_migration|execute_sql|db push|SQL editor|run\w* (?:the |a |this )?(?:\S+ )?SQL|releas\w* to (?:prod|production)|(?:re)?deploy\w*|merg(?:e|es|ed|ing)|create_session|send\w*|share\w*|secret\w*|token\w*)\b/gi;
// What the PM's go does not cover without a word (R6), each read narrowly, in the
// words the pages use. They gate the plan, so a hit costs one look and a miss is caught by the
// child's own reading of its plan, its reviews and the merge gate.
const NEEDS_A_GO: [string, RegExp][] = [
  ['a server secret', /(?<!\b(?:no|any|new|without) )\bsecrets?\b|\bAPI keys?\b/i],
  [
    'sharing',
    /\bshare[- ]?(?:links?|tokens?|pages?|sheets?)\b|\bsend[- ]sheet\b|\b(?:visit|report|public|guest)[- ]links?\b|\bsigned URLs?\b|\bshar(?:e|es|ing) (?:this|the|an?|your|their|its) (?:\w+ )?(?:visits?|reports?|records?|documents?|summar(?:y|ies)|histor(?:y|ies)|photos?|pets?|links?)\b/i,
  ],
  ['you in the session', /\binteractive(?:ly)? with the PM\b|\bnever auto\b/i],
  ['a production write', /\bproduction writes?\b|\b(?:writ|releas)(?:e|es|ing) to prod(?:uction)?\b|\bapply_migration\b|\bexecute_sql\b|\bdb push\b|\bSQL editor\b/i],
  [
    'a step nothing can undo',
    /\birreversible\b|\b(?:cannot|can['’]t|can not) be undone\b|\bpurg(?:e|es|ing)\b|\bhard[- ]delet(?:e|es|ing)\b|\bbackfill(?:s|ing)? (?:the|every|all|old|existing|production)\b|\brotat(?:e|es|ing) (?:the |a )?(?:\w+ )?(?:keys?|secrets?|tokens?)\b/i,
  ],
];
const linkless = (s: string) => s.replace(/\]\([^)\s]*\)/g, ']').replace(/https?:\/\/\S+/g, '');
// Mode (CUL-3041). A note may declare it: a sentence that is exactly `Mode: BUILD` or
// `Mode: DISCOVERY` (case as written; bold or code marks allowed), so prose ("dark mode:
// build the toggle") or a `Done when` clause never declares, and page.ts takes the field
// out of a fence, a quote or a line shared between rows. It is the one way a row whose note
// cites a spec reads BUILD, and the PM types it. BUILD still loses to a What cell or lane
// that names a spec, mock, brief, research or discovery, and to a note that declares both.
// With none declared every such word counts, as before (adversarial pass 2: every rule that
// guessed which words only cite a document had a quiet hole).
const MODE_DECLARED = /^[*_`]*Mode[*_`]*:[*_`\s]*(BUILD|DISCOVERY)[*_`]*\.?$/;
const MODE_WORD = /\b(spec|mock|brief|research|discovery)\b/i;
// The kept list decides what waits on the PM (CUL-2886): one module, read here, by the
// sweep, by merge-check and by the groomer. A stakes or scope call plan-gates a row; a
// taste call plan-gates a BUILD row (a DISCOVERY row's deliverable is the thing the PM
// reacts to). Copy inside nyx-voice and UX inside a ratified round are team calls now, so
// the old keyword match on `copy`, `string`, `label`, `mock`, `frame` is gone.
// A build note's fork named in advance: `Fork: <question>`, any case, bold or not. `Fork:
// none` (or no, n/a, a dash) names none.
const FORK = /\bforks?\b\**\s*[:—]\**\s*(.+?)(?:\?|\.(?=\s|$)|$)/gi;
const NO_FORK = /^\s*(?:none|no(?: fork)?|n\/a|[-—])\s*$/i;
// Schema work in words the kept list's schema rule does not hold (CUL-2997 adversarial pass 2).
const SCHEMA_WORDS = new RegExp(
  [
    String.raw`\bmigrat\w*`,
    String.raw`\bcreat\w*\s+(?:a |an |the )?(?:new |private |public )?(?:\S+\s+){0,2}(?:tables?|index(?:es)?|views?|functions?|triggers?|polic(?:y|ies)|types?|buckets?)\b`,
    String.raw`\badd\w*\s+(?:a |an |the )?(?:\S+\s+){0,2}(?:triggers?|polic(?:y|ies)|functions?)\b`,
    String.raw`\bRPCs?\b`,
    String.raw`\bSQL (?:functions?|files?)\b`,
    String.raw`\bRLS\b`,
    String.raw`\b(?:select|insert|update|delete|row|read|write|owner)\s+polic(?:y|ies)\b`,
    String.raw`\bNOT NULL\b`,
    String.raw`\bconstraints?\b`,
    String.raw`\bDDL\b`,
    String.raw`\b(?:grant|revoke)\w*\s+(?:select|insert|update|delete|execute|all|usage)\b`,
    String.raw`\bStorage buckets?\b`,
    String.raw`\b\w+_\w+ (?:type|enum)\b`,
  ].join('|'),
  'i',
);

export function gateOf(row: Pick<PageRow, 'what' | 'note' | 'migration'> & { lane?: string }, issue?: Pick<IssueFact, 'labels'>): Gate {
  const text = `${row.what} ${row.note}`;
  // Inside a `Done when` or `Verify:` clause, "the spec's … ACs" (or criteria, rules) is the
  // bar the row builds to, so it never makes the row DISCOVERY. Anywhere else, and any other
  // possessive, every word counts (CUL-2926, adversarial passes 1 and 2).
  // The What is its own sentence here, so its verb ("Updating a summary") never makes the note's
  // first citation the work.
  const forMode = `${row.what.trim().replace(/[.;]?$/, '.')} ${row.note}`.replace(/\b(?:Done when|Verify(?: with)?:)[^]*?(?:\.(?=\s|$)|$)/gi, (c) =>
    c.replace(/\b(?:spec|mock)['’]s\s+(?:[\w-]+\s+){0,2}(?:ACs?|acceptance criteria|criteria|rules?)\b/gi, ''),
  );
  const sentences = (x: string) => x.split(/(?<=[.;])\s+/);
  const declares = new Set(sentences(row.note).map((x) => MODE_DECLARED.exec(x.trim())?.[1]).filter(Boolean));
  const declared = declares.size === 1 ? ([...declares][0] as Gate['mode']) : undefined;
  const read = sentences(forMode).find((x) => !MODE_DECLARED.test(x.trim()) && MODE_WORD.test(x));
  const named = MODE_WORD.exec(`${row.what} ${row.lane ?? ''}`);
  const mode: Gate['mode'] = declared === 'DISCOVERY' || declares.size > 1 || (declared === 'BUILD' && named) ? 'DISCOVERY' : declared ?? (read || named ? 'DISCOVERY' : 'BUILD');
  const modeWhy =
    declares.size > 1
      ? 'its note declares both modes'
      : declared === 'BUILD' && named
        ? `its What or lane names the work ("${named[1]}"), which a declared BUILD does not undo`
        : declared
          ? 'declared'
          : read
            ? `"${MODE_WORD.exec(read)![1]}" in "${read.trim().slice(0, 80)}"`
            : named
              ? `"${named[1]}" in its lane`
              : undefined;
  // The What is read with the note, so a What that names the work sets both; one alone is a guess.
  const modeGuessed = declares.size > 1 || (!declared && !!read !== !!named);
  const k = keptOf({ labels: issue?.labels ?? [], files: pathsIn(text), text, migration: row.migration });
  // The kept reasons no longer plan-gate (A12, CUL-2995): in Correct the visit they gated
  // every row by file name, and 28 plan gos asked the PM nothing. `kept` is reported, and a
  // plan's fork is judged on it. What it used to catch the gate now catches itself (CUL-2997,
  // two adversarial passes): schema work the page's migration test misses (no migrations path,
  // no "Migration", no schema lane) is a migration, so it keeps its plan go. That errs loud.
  const scan = text.replace(/\brls-privacy-reviewer\b/gi, '');
  const migration =
    row.migration ||
    k.reasons.some((r) => r === 'stakes: schema' || r.startsWith('stakes: irreversible (SQL')) ||
    SCHEMA_WORDS.test(scan) ||
    /\b(?:schema|db|database|rls|sql|supabase)\b/i.test(row.lane ?? '');
  const planGated: string[] = [];
  if (migration) planGated.push('migration');
  // The label `Gate: deploy` says a production write in one word, whatever the note says.
  const deploys = k.reasons.some((r) => r.startsWith('stakes: a production write'));
  for (const [why, words] of NEEDS_A_GO) if (words.test(linkless(text)) || (deploys && why === 'a production write')) planGated.push(why);
  for (const m of row.note.matchAll(FORK)) if (!NO_FORK.test(m[1])) planGated.push(`fork: ${m[1].trim()}`);
  const line = planGated.length ? 'plan' : 'routine';
  const privileged = [...new Set([...linkless(text).matchAll(PRIVILEGED)].map((m) => m[1].toLowerCase()))];
  return { mode, modeWhy, modeGuessed, planGated, line, kept: k.kept, keptReasons: k.reasons, privileged, migration };
}

// What a child does once its plan is posted (A12, CUL-2995). `forks` is the session's own
// reading of its plan: each question with options and the kept list's answer for it. A
// `none` answer is a team call, decided at once, so it never stops the row.
export type PlanFork = { question: string; kept: Kept };
export function planVerdict(gate: Gate, forks: PlanFork[]): string {
  const why = [...gate.planGated, ...forks.filter((f) => f.kept !== 'none').map((f) => `${f.kept} fork: ${f.question}`)];
  return why.length ? `stops (${why.join('; ')})` : 'proceeds';
}

// A merge the check will print `production:` for: a landing that deploys an Edge Function
// or edits the gate's files (CUL-1654). The check on the head decides; this forecasts it.
const PRODUCTION_MERGE = /supabase\/functions\/|\bEdge Functions?\b|\bredeploys?\b|\.claude\/hooks\/|\.claude\/settings|edge-deploy|deploy-edge|merge-check/i;

export function asksOf(
  row: Pick<PageRow, 'what' | 'note' | 'migration' | 'mergeGate'>,
  gate: Gate,
  opts: { covered: boolean; rulings: number; productionLib?: string[] },
): Asks {
  const parts: string[] = [];
  if (!opts.covered) parts.push('the pick');
  if (gate.line === 'plan') parts.push(`its plan, then a go typed in its session (plan-gated: ${gate.planGated.join(', ')})`);
  if (gate.mode === 'DISCOVERY' && !gate.modeGuessed) parts.push('your answer to what it brings back');
  // One `apply` per migration file the note names (at least one when the row is a migration).
  const files = new Set([...`${row.what} ${row.note}`.matchAll(/supabase\/migrations\/(\d+[a-z]?)_/g)].map((m) => m[1]));
  if (gate.migration) for (let i = 0; i < Math.max(1, files.size); i++) parts.push('apply <NNN>');
  const t = `${row.what} ${row.note}`;
  // A gate the note states is one typed merge, unless the `apply` counted above is that gate.
  const gated = !!row.mergeGate && !(gate.migration && /\bapply\b/.test(row.mergeGate));
  if (gated || PRODUCTION_MERGE.test(t) || (opts.productionLib ?? []).some((f) => t.includes(f))) parts.push('merge');
  for (let i = 0; i < opts.rulings; i++) parts.push('the pending ruling');
  return { n: parts.length, parts };
}

// ---------------------------------------------------------------------------------

const ms = (iso: string) => new Date(iso).getTime();

function migrationsIn(files: string[] = []): { number: string; name: string; file: string }[] {
  return files
    .map((f) => /^supabase\/migrations\/(\d+)_(.+)\.sql$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ number: m[1], name: m[2], file: m[0] }));
}

function writesProduction(files: string[], productionLib: string[]): boolean {
  return files.some(
    (f) => f.startsWith('supabase/functions/') || f.startsWith('supabase/migrations/') || productionLib.includes(f) || /app_config/.test(f),
  );
}

function noteWritesProduction(row: PageRow, productionLib: string[]): boolean {
  const t = `${row.what} ${row.note}`;
  return row.migration || /supabase\/functions\/|\bredeploys\b|\bapp_config\b|\bEdge Function\b|\bserver\b/i.test(t) || productionLib.some((f) => t.includes(f));
}

type ProjectCtx = { alias: string; name: string; slug: string; nameSlug: string; page: Page };

function ctxOf(p: ProjectInput): ProjectCtx {
  const page = parsePage(p.description);
  const alias = aliasOf(p.name, page);
  return { alias, name: p.name, slug: slugOf(alias), nameSlug: slugOf(p.name), page };
}

// A title that opens with this name, whole: `Engines v3.1 PR-02` is not `Engines v3`'s.
const opensWith = (title: string, name: string) => title.toLowerCase().startsWith(name.toLowerCase()) && !/^[.-]?\w/.test(title.slice(name.length));

// Two names for one file: a folder holds what is under it, and a page may write a short path.
export const sameFile = (a: string, b: string) => a === b || (a.endsWith('/') && b.startsWith(a)) || (b.endsWith('/') && a.startsWith(b)) || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

const REVERT = /^Revert "(.+)"/; // the title GitHub's own Revert button writes
const CLOSED = /^(done|canceled|cancelled|duplicate)$/i;

const idsIn = (text: string) => [...new Set([...text.matchAll(/\bCUL-\d+\b/g)].map((m) => m[0]))];

// Step 1's match, row → PRs (newest first). `rivals`: the other projects' names, since the
// longest one a title opens with is whose PR it is. `misfiled`: merges a number or a tick gives to
// a row whose own issue is not known to be closed while they name another row, by its issue or its
// number. A tick one line off, or a number used twice, would free what waits for that row; which of
// the two is right is for a reader. The other row may be one whose own number nobody can read: "07
// (first try)", once 07 is new work. `parts`: merges that built only a part of a row, which is then
// what is left of it. Of the six real rows with one, four were finished; one had its main work to do
// and one only the PM's own step (measured 2026-12-28), so none of them passes as the whole row.
// `tries`: those of them that came from the row's own session, by its number or its branch.
type Misfiled = { pr: PrFact; names: string };
function matchPrs(ctx: ProjectCtx, prs: PrFact[], issues: Record<string, IssueFact>, rivals: string[], finds: Set<string>): { of: Map<RowId, PrFact[]>; misfiled: Map<RowId, Misfiled>; parts: Map<RowId, number[]>; tries: Map<RowId, PrFact[]> } {
  const out = new Map<RowId, PrFact[]>();
  const misfiled = new Map<RowId, Misfiled>();
  const parts = new Map<RowId, number[]>();
  const tries = new Map<RowId, PrFact[]>();
  const rows = ctx.page.rows.filter((r) => r.id);
  const matched = new Set<number>();
  const owner = new Map<RowId, RowId>(); // '03' → '03 + 04'
  for (const r of rows) for (const part of r.id.split(' + ')) owner.set(normRow(part), r.id);
  // The rows of this page one of its own pull requests names, by the number in its title or its branch.
  const named = (pr: PrFact): RowId[] => {
    const name = [ctx.alias, ctx.name].filter((x) => opensWith(pr.title, x)).sort((a, b) => b.length - a.length)[0];
    const ours =
      (!!name && !rivals.some((r) => r.length > name.length && opensWith(pr.title, r))) ||
      pr.headRef.startsWith(`claude/${ctx.slug}-pr`) ||
      pr.headRef.startsWith(`claude/${ctx.nameSlug}-pr`);
    if (!ours) return [];
    // `PR-03 + 04: …` is both rows'. A row named later in the title is a mention.
    const title = /\bPR-\d{2}[a-z]?\b(?:\s*\+\s*(?:PR-)?\d{2}[a-z]?\b|\s*(?:&|,|and)\s*PR-\d{2}[a-z]?\b)*/.exec(pr.title)?.[0].match(/\d{2}[a-z]?/g);
    const branch = new RegExp(`^claude/(?:${ctx.slug}|${ctx.nameSlug})-pr(\\d{2}[a-z]?)-`).exec(pr.headRef)?.[1];
    return (title ?? (branch ? [branch] : [])).flatMap((x) => owner.get(normRow(x)) ?? []);
  };
  // Whose an id is: the row's that has it as its issue, else the row's whose cell names it as the part
  // it builds, else the row's whose issue it is a part of.
  const rowsOf = (id: string, among: PageRow[]): PageRow[] => {
    const up = issues[id]?.parentId;
    return [among.filter((r) => r.issues.includes(id)), among.filter((r) => r.named.includes(id)), among.filter((r) => !!up && r.issues.includes(up))].find((l) => l.length) ?? [];
  };
  const open = (i: string) => !CLOSED.test(issues[i]?.state ?? ''); // one nobody read may be
  const onlyPart = (r: PageRow, ids: string[]) => !ids.some((i) => r.issues.includes(i) || r.named.includes(i)) && ids.some((i) => rowsOf(i, rows).includes(r));
  const partly = (row: RowId, pr: PrFact) => {
    parts.set(row, [...new Set([...(parts.get(row) ?? []), pr.number])]);
  };
  const add = (row: RowId, pr: PrFact) => {
    const own = rows.find((r) => r.id === row)!.issues;
    const says = idsIn(pr.title).flatMap((i) => rowsOf(i, ctx.page.rows).map((r) => r.id));
    const numbers = named(pr);
    const byNumber = numbers.length > 0 && !numbers.includes(row);
    if (pr.state === 'merged' && (byNumber || says.length) && own.length && !says.includes(row) && own.every(open))
      return void misfiled.set(row, { pr, names: [...idsIn(pr.title), ...(byNumber ? numbers.map((r) => `PR-${r}`) : [])].join(', ') });
    const l = out.get(row) ?? [];
    if (!l.includes(pr)) l.push(pr);
    out.set(row, l);
    matched.add(pr.number);
  };
  // Under the row's own number, one that names only a part of its open issue is that part, unless
  // another row carries that issue too: the rest is then that one's (37 of Out of beta, whose first
  // half merged as CUL-1549 and whose second became 37b).
  const carried = (r: PageRow) => rows.some((o) => o !== r && [...o.issues, ...o.parents].some((i) => r.issues.includes(i)));
  for (const pr of prs)
    for (const row of named(pr)) {
      const r = rows.find((x) => x.id === row)!;
      if (pr.state === 'merged' && r.issues.some(open) && !carried(r) && onlyPart(r, idsIn(pr.title))) {
        partly(row, pr);
        tries.set(row, [...(tries.get(row) ?? []), pr]);
      } else add(row, pr);
    }
  for (const r of rows) {
    if (r.shippedNumber) {
      const pr = prs.find((p) => p.number === r.shippedNumber);
      if (pr) add(r.id, pr);
    }
    if (r.shippedTitle) {
      const pr = prs.find((p) => p.title.trim() === r.shippedTitle);
      if (pr) add(r.id, pr);
    }
  }
  // By the issues a title names. One that several rows share says nothing of which (11a, 12 and 11b
  // all name CUL-1267). The open ones come last, since what has merged says what they are.
  for (const pr of [...prs].sort((a, b) => Number(a.state === 'open') - Number(b.state === 'open'))) {
    // GitHub's Revert quotes the title it takes back, issue id and all: once merged, it built no row.
    if (matched.has(pr.number) || (pr.state !== 'open' && REVERT.test(pr.title))) continue;
    const ids = idsIn(pr.title);
    const rowsIn = (list: string[]) => [...new Set(list.map((i) => rowsOf(i, rows)).filter((of) => of.length === 1).flat())];
    const hit = rowsIn(ids);
    // The whole row: its own issue, with none of the others it holds left open, or the part its cell
    // names. A part never is, however its issue was closed: whoever closes the last part closes the
    // whole (CLAUDE.md), and a find filed as a part can be the last one.
    const whole = (r: PageRow, by = ids) => {
      const all = (its: string[]) => its.every((i) => by.includes(i) || !open(i));
      return (r.named.some((i) => by.includes(i)) && all(r.named)) || (!onlyPart(r, by) && all(r.issues));
    };
    // What a merge finished stands in the bracket that ends its title (CLAUDE.md), so where the title
    // names several rows it is the one that bracket names whole.
    const last = idsIn(/\((?:\[?CUL-\d+\]?|and|fixes|[\s,+&/])+\)\s*$/.exec(pr.title)?.[0] ?? '');
    const built = hit.length === 1 ? hit.filter((r) => whole(r)) : rowsIn(last).filter((r) => whole(r, last));
    // A find filed as a part of a row that had merged, whose issue is closed, is no work of that row.
    // Anything else is what was left of it: a first half that names the whole of a row closes its
    // issue too, and the rest may be written down only then.
    const later = (r: PageRow) => {
      const landed = (out.get(r.id) ?? []).filter((p) => p.state === 'merged');
      return onlyPart(r, ids) && !r.issues.some(open) && landed.length > 0 && landed.every((p) => ids.every((i) => finds.has(i) && ms(issues[i]?.createdAt ?? '') > ms(p.mergedAt ?? '')));
    };
    for (const r of hit) {
      if (pr.state === 'open' && later(r)) continue;
      // Open, it holds every row it names. Over, it is a row's when it names no other, or finished it.
      if (pr.state === 'open' || (pr.state === 'merged' ? built.length === 1 && built[0] === r : hit.length === 1 || built.includes(r))) add(r.id, pr);
      else if (pr.state === 'merged' && !whole(r)) partly(r.id, pr);
    }
  }
  for (const l of out.values()) l.sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  return { of: out, misfiled, parts, tries };
}

// A day old and nobody on it, a claim is stale; one whose session still works, or whose branch
// has an open PR, never is. `unread`: only its session can say, and nobody read that one.
function liveClaim(c: ClaimFact, now: number, prs: PrFact[], sessions: Record<string, SessionBucket>): boolean | 'unread' {
  if (c.released) return false;
  const merged = prs.some((p) => p.state === 'merged' && p.headRef === c.branch && p.title.includes(c.issue));
  if (merged) return false;
  const open = prs.some((p) => p.state === 'open' && p.headRef === c.branch);
  return now - ms(c.at) < DAY || open || (!!c.session && (sessions[c.session] ? isAlive(sessions[c.session]) : 'unread'));
}

const askWhatOf = (sessions: string[]) => `what these sessions are doing: ${[...new Set(sessions)].join(', ')} (get_session each, into \`sessions\`; "gone" when there is none)`;
const isWaiting = (b?: SessionBucket) => b === 'blocked' || b === 'review_ready';
const isAlive = (b?: SessionBucket) => b === 'working' || isWaiting(b);

const partsOf = (id: RowId) => id.split(' + ').map(normRow);
const names = (l: Launch, row: Pick<PageRow, 'id'>) => partsOf(l.row).some((x) => partsOf(row.id).includes(x));

// The launches of one row, newest first: by its number, or by its own issue when no other row
// shares it, so a row started with `--row CUL-NNN`, or under a number the page has changed since,
// is not started again.
export function launchesOf(launches: Launch[], alias: string, row: Pick<PageRow, 'id' | 'issues'>, page: Pick<Page, 'rows'>): Launch[] {
  const own = new Set(row.issues.filter((i) => page.rows.filter((r) => r.issues.includes(i)).length === 1));
  return launches.filter((l) => l.project === alias && (names(l, row) || (own.has(l.issue) && !page.rows.some((r) => names(l, r))))).sort((a, b) => ms(b.at) - ms(a.at));
}

// What a row waits for: the numbers in its After and before it in a chain, and the issues.
export function waitsFor(page: Pick<Page, 'order'>, row: PageRow, issues: Record<string, IssueFact>): { rows: RowId[]; issues: string[] } {
  const chained = page.order.flatMap((o) => (o.kind === 'chain' ? o.rows.slice(0, Math.max(0, o.rows.findIndex((x) => partsOf(row.id).includes(x)))) : []));
  return {
    rows: [...new Set([...row.after.flatMap((a) => (a.kind === 'pr' ? [a.row] : [])), ...chained])],
    issues: [...row.after.flatMap((a) => (a.kind === 'issue-merged' ? [a.issue] : [])), ...row.issues.flatMap((i) => (issues[i]?.blockedBy ?? []).filter((b) => b.open).map((b) => b.id))],
  };
}

// The rows off the Done means path that a row on it waits for, straight or through another. No go
// starts one, so the project stands still until the PM names it.
export function neededOffPath(page: Page, issues: Record<string, IssueFact>, landed: (row: RowId) => boolean = () => false): Needed[] {
  const rows = page.rows.filter((r) => r.id && !landed(r.id));
  const onPath = (r: PageRow) => partsOf(r.id).some((x) => page.doneMeans?.includes(x));
  const by = new Map<RowId, RowId[]>();
  const ask = rows.filter(onPath);
  for (const r of ask) {
    const on = waitsFor(page, r, issues);
    for (const x of rows.filter((o) => !onPath(o) && o !== r && (partsOf(o.id).some((part) => on.rows.includes(part)) || o.issues.some((i) => on.issues.includes(i))))) {
      if (!by.has(x.id)) ask.push(x);
      by.set(x.id, [...(by.get(x.id) ?? []), r.id]);
    }
  }
  return [...by].map(([row, of]) => ({ row, by: of }));
}

export function planDispatch(given: PlanInput): Plan {
  // A merge that was undone on main has not merged, for the row or for what waits on it. GitHub's
  // own Revert button writes no ledger line, so a merged `Revert "…"` undoes the title it quotes.
  // `at`: when it was undone, or where nothing says, when it had merged.
  const undone = new Map<number, { why?: string; at?: string }>((given.rollbacks ?? []).map((r) => [r.pr, { why: r.why, at: r.at ?? given.prs.find((p) => p.number === r.pr)?.mergedAt }]));
  // Newest first, since a revert that was itself reverted undoes nothing.
  for (const r of [...given.prs].sort((a, b) => b.number - a.number)) {
    const title = r.state === 'merged' && !undone.has(r.number) ? REVERT.exec(r.title)?.[1] : undefined;
    const of = title && given.prs.filter((p) => p.state === 'merged' && p.title.trim() === title.trim() && p.number < r.number).sort((a, b) => b.number - a.number)[0];
    if (of && !undone.has(of.number)) undone.set(of.number, { why: `reverted by #${r.number}`, at: r.mergedAt ?? r.createdAt });
  }
  const input = { ...given, prs: given.prs.map((p) => (p.state === 'merged' && undone.has(p.number) ? { ...p, state: 'closed' as const } : p)) };
  // The last word on a row's or an issue's pull requests: its newest merge, or the one that was
  // undone since. A follow-up that landed in between does not bring back what was taken out.
  const undoneAt = (p: PrFact) => ms(undone.get(p.number)!.at ?? p.createdAt);
  const mergedAt = (p: PrFact) => ms(p.mergedAt ?? p.createdAt);
  const lastWord = (prs: PrFact[]): { merged?: PrFact; back?: PrFact } => {
    const merged = prs.filter((p) => p.state === 'merged').sort((a, b) => mergedAt(b) - mergedAt(a))[0];
    const back = prs.filter((p) => undone.has(p.number)).sort((a, b) => undoneAt(b) - undoneAt(a))[0];
    return merged && !(back && undoneAt(back) >= mergedAt(merged)) ? { merged } : { back };
  };
  const now = ms(input.now);
  const cap = input.cap ?? CAP;
  const lib = input.productionLib ?? [];
  const applied = new Set(input.appliedMigrations ?? []);
  const me = ctxOf(input.project);
  const others = (input.others ?? []).map(ctxOf);
  const all = [me, ...others];
  const finds = new Set((input.findings ?? []).filter(isFinding).map((c) => c.id));
  const matches = new Map(all.map((c) => [c.alias, matchPrs(c, input.prs, input.issues, all.filter((x) => x !== c).flatMap((x) => [x.alias, x.name]), finds)]));
  const prsOf = new Map([...matches].map(([alias, m]) => [alias, m.of]));
  const rowOfPr = new Map<number, { ctx: ProjectCtx; row: PageRow }>();
  for (const c of all)
    for (const [rid, prs] of prsOf.get(c.alias)!)
      for (const pr of prs) rowOfPr.set(pr.number, { ctx: c, row: c.page.rows.find((r) => r.id === rid)! });

  const claims = input.claims.filter((c) => liveClaim(c, now, input.prs, input.sessions) === true);
  const claimByIssue = new Map(claims.map((c) => [c.issue, c]));
  // A claim on a sub-issue holds the row whose issue is its parent, unless a launch says which
  // row that sub-issue is.
  for (const c of claims) {
    const up = input.issues[c.issue]?.parentId;
    if (up && !claimByIssue.has(up) && !input.launches.some((l) => l.issue === c.issue && /^\d/.test(l.row))) claimByIssue.set(up, c);
  }
  // The launch that speaks for a row: one whose session is still there, one that stopped to ask,
  // else the newest. A session filed by an issue two rows share is both rows'.
  const aliveIn = (l: Launch) => !!l.session && isAlive(input.sessions[l.session]);
  const launchesFor = (ctx: ProjectCtx, row: PageRow): Launch[] => [
    ...launchesOf(input.launches, ctx.alias, row, ctx.page),
    ...input.launches.filter((l) => l.project === ctx.alias && row.issues.includes(l.issue) && !ctx.page.rows.some((r) => names(l, r))),
  ];
  const launchFor = (ctx: ProjectCtx, row: PageRow): Launch | undefined => {
    const its = launchesFor(ctx, row);
    return its.find(aliveIn) ?? its.find(asksPm) ?? launchesOf(input.launches, ctx.alias, row, ctx.page)[0];
  };
  // An idle session the PM owes an answer: its list entry says so, or its newest wake says it
  // stopped (one that posts its plan and ends its turn can read `completed`).
  const asksPm = (l?: Launch): boolean => {
    const bucket = l?.session ? input.sessions[l.session] : undefined;
    if (isWaiting(bucket)) return true;
    if (bucket !== 'completed' && bucket !== 'failed') return false;
    return (input.wakes ?? []).filter((w) => w.session === l!.session).sort((a, b) => ms(b.at) - ms(a.at))[0]?.kind === 'stopped';
  };

  // ---- parked PRs (step 0 / step 1) --------------------------------------------------
  const noSession: string[] = []; // launches whose session nobody read, and which only it can answer for
  const parkedPrs = new Map<number, { pr: PrFact; label: string }>();
  for (const pr of input.prs.filter((p) => p.state === 'open')) {
    const hit = rowOfPr.get(pr.number);
    if (!hit) continue;
    const migs = migrationsIn(pr.files);
    const gated = !!hit.row.mergeGate || migs.some((m) => !applied.has(m.name));
    if (!gated) continue;
    const launch = launchFor(hit.ctx, hit.row);
    const bucket = launch?.session ? input.sessions[launch.session] : undefined;
    // Its session may be building still: parking it would free its slot, so it keeps the slot.
    if (launch?.session && !bucket) {
      noSession.push(`${launch.session} (${hit.ctx.alias} PR-${hit.row.id})`);
      continue;
    }
    const idle = bucket
      ? bucket !== 'working'
      : now - ms(pr.lastCommitAt ?? pr.createdAt) >= DAY && !hit.row.issues.some((i) => claimByIssue.has(i));
    if (idle) parkedPrs.set(pr.number, { pr, label: `${labelRow(hit.ctx, me, hit.row.id)} (#${pr.number}, parked)` });
  }

  // ---- in flight (step 4) -------------------------------------------------------------
  const inFlight: InFlight[] = [];
  const seenIssue = new Set<string>();
  const seenBranch = new Set<string>();
  const seenSession = new Set<string>();
  // Dedup keys are each item's OWN issue and its branch, never a parent or a row's shared
  // issue: two sub-issues of one parent are two sessions (one sub-issue per PR, CUL-1397).
  // A live session takes a slot of its own, whatever else is on its issue.
  const push = (f: InFlight, live?: string) => {
    if (live ? seenSession.has(live) : f.issues.some((i) => seenIssue.has(i)) || (f.branch && seenBranch.has(f.branch))) return;
    if (live) seenSession.add(live);
    f.issues.forEach((i) => seenIssue.add(i));
    if (f.branch) seenBranch.add(f.branch);
    inFlight.push(f);
  };
  const prFacts = (pr?: PrFact) => ({
    writesProduction: !!pr && writesProduction(pr.files ?? [], lib),
    migration: !!pr && migrationsIn(pr.files).length > 0,
  });

  // (a) launched rows, every project, that are running or waiting on you
  const noPage: string[] = []; // live rows of a project whose page is not in the facts
  const noRow: string[] = []; // live sessions under a number this page does not have
  for (const l of [...input.launches].sort((a, b) => ms(a.at) - ms(b.at))) {
    const ctx = all.find((c) => c.alias === l.project);
    const its = ctx?.page.rows.filter((r) => r.id && launchesOf([l], ctx.alias, r, ctx.page).length) ?? [];
    const row = its.find((r) => !prsOf.get(ctx!.alias)!.get(r.id)?.some((p) => p.state === 'merged')) ?? its[0];
    // The part it merged first is not its row, so while it builds the rest it is still in flight.
    const built = row && ctx ? matches.get(ctx.alias)!.parts.get(row.id) : undefined;
    const prs = (row && ctx ? prsOf.get(ctx.alias)!.get(row.id) : undefined) ?? input.prs.filter((p) => p.headRef === l.branch && !built?.includes(p.number));
    const pr = prs.find((p) => p.state === 'open') ?? prs.find((p) => p.state === 'merged');
    if (pr?.state === 'merged') continue;
    if (pr && parkedPrs.has(pr.number)) continue;
    const bucket = l.session ? input.sessions[l.session] : 'gone';
    if (!pr && !bucket) noSession.push(`${l.session} (${l.project} ${/^\d/.test(l.row) ? `PR-${normRow(l.row)}` : l.issue})`);
    const waiting = !!pr || asksPm(l);
    const running = bucket === 'working';
    if (!waiting && !running) continue; // died
    if (!ctx) noPage.push(`${l.project} ${/^\d/.test(l.row) ? `PR-${normRow(l.row)}` : l.issue}`);
    if (ctx === me && !pr && /^\d/.test(l.row) && !me.page.rows.some((r) => names(l, r) || r.issues.includes(l.issue))) noRow.push(`${l.session} (PR-${normRow(l.row)})`);
    const label = `${ctx && /^\d/.test(l.row) ? labelRow(ctx, me, normRow(l.row)) : `${ctx === me ? '' : `${l.project} `}${l.row}`}${pr ? ` (#${pr.number})` : running ? ' (running)' : ''}`;
    const pf = prFacts(pr);
    push({
      label,
      why: 'launch',
      issues: [l.issue],
      branch: pr?.headRef ?? l.branch,
      waitsOnPm: waiting && !running,
      writesProduction: pf.writesProduction || (!!row && noteWritesProduction(row, lib)),
      migration: pf.migration || !!row?.migration,
    }, aliveIn(l) ? l.session : undefined);
  }
  // (b) open PRs from claude/* branches with a commit in the last 24 hours, not parked
  for (const pr of input.prs.filter((p) => p.state === 'open' && p.headRef.startsWith('claude/'))) {
    if (parkedPrs.has(pr.number)) continue;
    if (now - ms(pr.lastCommitAt ?? pr.updatedAt ?? pr.createdAt) >= DAY) continue;
    const hit = rowOfPr.get(pr.number);
    const named = [...pr.title.matchAll(/CUL-\d+/g)].map((m) => m[0]);
    const pf = prFacts(pr);
    push({
      label: hit ? `${labelRow(hit.ctx, me, hit.row.id)} (#${pr.number})` : `#${pr.number} (${pr.headRef}, ${ageOf(now, pr.lastCommitAt ?? pr.createdAt)})`,
      why: 'open-pr',
      issues: named,
      branch: pr.headRef,
      waitsOnPm: !pr.draft, // a draft asks the PM for nothing yet
      writesProduction: pf.writesProduction,
      migration: pf.migration || !!hit?.row.migration, // its file may not be pushed yet
    });
  }
  // (c) live claims, this project's or any other
  for (const c of claims) {
    const hit = all.flatMap((ctx) => ctx.page.rows.filter((r) => r.issues.includes(c.issue)).map((row) => ({ ctx, row })))[0];
    const bucket = c.session ? input.sessions[c.session] : undefined;
    push({
      label: hit ? `${labelRow(hit.ctx, me, hit.row.id)} (claim, ${c.branch})` : `${c.issue} (claim, ${c.branch})`,
      why: 'claim',
      issues: [c.issue],
      branch: c.branch,
      waitsOnPm: bucket ? bucket !== 'working' : false,
      writesProduction: !!hit && noteWritesProduction(hit.row, lib),
      migration: !!hit?.row.migration,
    });
  }

  // ---- reservations (step 3) ---------------------------------------------------------
  const reserving = input.prs.filter(
    (p) => p.state === 'open' && (parkedPrs.has(p.number) || now - ms(p.updatedAt ?? p.lastCommitAt ?? input.now) < FORTNIGHT), // touched when nobody says: now
  );
  const holderOf = (pr: PrFact) => {
    const hit = rowOfPr.get(pr.number);
    return `#${pr.number}${hit ? ` (${labelRow(hit.ctx, me, hit.row.id)}${parkedPrs.has(pr.number) ? ', parked' : ''})` : ''}`;
  };
  const noFiles = reserving.filter((p) => !p.files).map((p) => `#${p.number}`);
  const unread = [
    ...(noSession.length ? [askWhatOf(noSession)] : []),
    ...(noFiles.length ? [`the changed files of ${noFiles.join(', ')} (into each open PR's \`files\`), which other rows must stay out of`] : []),
    ...(noPage.length ? [`the page of each project with work in flight here: ${[...new Set(noPage)].join(', ')} (add it to \`others\`)`] : []),
    ...(noRow.length ? [`which row these sessions build, since the page has no such number: ${[...new Set(noRow)].join(', ')} (its row or its issue now, in \`launches\`)`] : []),
  ];
  const fileHolders = new Map<string, string[]>();
  for (const pr of reserving) for (const f of pr.files ?? []) fileHolders.set(f, [...(fileHolders.get(f) ?? []), holderOf(pr)]);
  const migrationNumbers: Record<string, string[]> = {};
  for (const f of input.mainMigrations) {
    const m = /^(\d+)_/.exec(f.replace(/^supabase\/migrations\//, ''));
    if (m) migrationNumbers[m[1]] = [...(migrationNumbers[m[1]] ?? []), 'main'];
  }
  const prMigrations = reserving
    .flatMap((pr) => migrationsIn(pr.files).map((m) => ({ pr, ...m })))
    .sort((a, b) => a.pr.number - b.pr.number);
  for (const m of prMigrations) migrationNumbers[m.number] = [...(migrationNumbers[m.number] ?? []), holderOf(m.pr)];
  // The lower PR keeps a number; main outranks every PR (the migration-numbers CI job's rule).
  const clashes: MigrationClash[] = Object.entries(migrationNumbers)
    .filter(([, h]) => h.length > 1)
    .map(([number, h]) => ({ number, keeps: h[0], renumbers: h.slice(1) }));
  const top = Math.max(0, ...Object.keys(migrationNumbers).map(Number));
  const nextMigration = String(top + 1).padStart(3, '0');

  // ---- slots and sub-limits (step 4) -------------------------------------------------
  const parked = [...parkedPrs.values()].map(({ pr, label }) => ({ pr: pr.number, label, files: pr.files ?? [] }));
  const subLimits = {
    waitingOnPm: inFlight.filter((f) => f.waitsOnPm).length,
    writesProduction: inFlight.filter((f) => f.writesProduction).length + parked.filter((p) => writesProduction(p.files, lib)).length,
    migrations: inFlight.filter((f) => f.migration).length,
  };
  const firstDispatch = !!input.project.firstDispatch && !input.go; // a go lifts it (R6)
  const rawSlots = cap - inFlight.length;
  const slots = Math.max(0, firstDispatch ? Math.min(1, rawSlots) : rawSlots);
  const arithmetic = `${cap}${inFlight.length ? inFlight.map((f) => ` − ${f.label}`).join('') : ' − nothing in flight'} = ${Math.max(0, rawSlots)}${firstDispatch ? ' (first dispatch: 1 slot at most)' : ''}`;

  // ---- verdicts (step 3) -------------------------------------------------------------
  const myPrs = prsOf.get(me.alias)!;
  const rowIssueSet = new Set(me.page.rows.flatMap((r) => r.issues));
  // What is left of a row that merges in parts: one of its issue's that is open, and no row of its own.
  const partOpen = (row: PageRow) => Object.entries(input.issues).some(([i, f]) => !!f.parentId && row.issues.includes(f.parentId) && !CLOSED.test(f.state) && !rowIssueSet.has(i));
  // The pull request a page ticks for its row, which stands whatever was taken back beside it: whether
  // that mattered is a reader's to say, and the tick is that word. While the row's issue or a part of
  // it is open, as whoever takes a merge back leaves it, the tick may be from before and says nothing.
  // Nor does it of one that merged later, unless the page says that beside it: `✓ #903 (#904 undone)`.
  const goneSince = (row: PageRow, prs: PrFact[], stood: PrFact) =>
    prs.filter((p) => undone.has(p.number) && mergedAt(p) > mergedAt(stood) && !unlinked(row.cell).includes(`#${p.number} undone`));
  const tickedBy = (row: PageRow, prs: PrFact[]): PrFact | undefined => {
    const left = partOpen(row) || row.issues.some((i) => !CLOSED.test(input.issues[i]?.state ?? ''));
    const tick = left ? undefined : prs.find((p) => p.state === 'merged' && p.number === row.shippedNumber);
    return tick && !goneSince(row, prs, tick).length ? tick : undefined;
  };
  const stateOf = (row: PageRow): RowState => {
    const prs = myPrs.get(row.id) ?? [];
    const open = prs.find((p) => p.state === 'open');
    if (open) return parkedPrs.has(open.number) ? { kind: 'parked', pr: open.number } : { kind: 'open', pr: open.number };
    const merged = tickedBy(row, prs) ?? lastWord(prs).merged;
    if (merged && !row.twice) return { kind: 'merged', pr: merged.number };
    const l = launchFor(me, row);
    const bucket = l?.session ? input.sessions[l.session] : undefined;
    if (l && bucket === 'working') return { kind: 'running', since: l.at, branch: l.branch };
    // Idle on a question, it is still this row's session however old its claim is: a day on,
    // the row read as free, was proposed again and its files were anyone's (2026-12-24).
    if (l && asksPm(l)) return { kind: 'running', since: l.at, branch: l.branch, onYou: l.session };
    return { kind: 'none' };
  };
  const states = new Map(me.page.rows.filter((r) => r.id).map((r) => [r.id, stateOf(r)]));
  // `03 + 04` ships as one row: an order rule or a path names its parts.
  const rowOfPart = (part: RowId) => [...states.keys()].find((k) => k === part || partsOf(k).includes(part));
  const mergedRow = (id: RowId) => {
    const own = [...states.entries()].find(([k]) => k === id || k.split(' + ').map(normRow).includes(id));
    return own?.[1].kind === 'merged';
  };
  const busy = (part: RowId) => {
    const id = rowOfPart(part);
    const s = id ? states.get(id)?.kind : undefined;
    return s === 'open' || s === 'running' || s === 'parked' || !!me.page.rows.find((r) => r.id === id)?.issues.some((i) => claimByIssue.has(i));
  };

  // Linear calls an issue Done for ever, and the merge that closed it may have been undone. The tick of
  // the row that carries it settles that, for the pull requests of that row.
  const issueUndone = (i: string) => {
    const carry = all.flatMap((c) => c.page.rows.filter((r) => r.issues.includes(i)).map((r) => ({ r, its: prsOf.get(c.alias)!.get(r.id) ?? [] })));
    const settled = (p: PrFact) => {
      const of = carry.filter((x) => undone.has(p.number) && x.its.includes(p));
      return of.length > 0 && of.every((x) => tickedBy(x.r, x.its));
    };
    return lastWord(input.prs.filter((p) => !REVERT.test(p.title) && (new RegExp(`\\b${i}\\b`).test(p.title) || rowOfPr.get(p.number)?.row.issues.includes(i)) && !settled(p))).back?.number;
  };
  // An issue a row carries is that row's work, on this page or on another one that was read. It is
  // over when the row has merged: a pull request that only names it closes it early, and nothing
  // reopens it when its merge is undone.
  const carriedBy = (i: string, row: PageRow): { label: string; merged: boolean; away?: true }[] => {
    const here = me.page.rows.filter((r) => r.id && r.id !== row.id && r.issues.includes(i)).map((r) => ({ label: `PR-${r.id}`, merged: mergedRow(r.id) }));
    const there = (c: ProjectCtx, r: PageRow) => !!(r.shippedNumber || r.shippedTitle || prsOf.get(c.alias)!.get(r.id)?.some((p) => p.state === 'merged'));
    return here.length ? here : others.flatMap((c) => c.page.rows.filter((r) => r.id && r.issues.includes(i)).map((r) => ({ label: labelRow(c, me, r.id), merged: there(c, r), away: true as const })));
  };
  // Of a row on another page the merge may only not have been read, and this page has no line that says so.
  const unbuilt = (i: string, row: PageRow): { why: string; look?: string } | undefined => {
    const on = carriedBy(i, row);
    if (!on.length || on.some((x) => x.merged)) return undefined;
    const names = on.map((x) => x.label).join(' or ');
    const look = `it waits for ${i}, which is Done, and no merged pull request of ${names} was read. Read what closed it: a pull request that built it goes into \`prs\`, a wait for what needed none is ticked or its \`blocked by\` taken off, and one closed too early is opened again`;
    return { why: `after ${names}, not merged`, ...(on.some((x) => x.away) ? { look } : {}) };
  };
  // Work of another page, by its issue: in flight, claimed, or in an open PR, parked or not.
  const issueBusy = (i: string) =>
    inFlight.some((f) => f.issues.includes(i)) ||
    claimByIssue.has(i) ||
    input.prs.some((p) => p.state === 'open' && (new RegExp(`\\b${i}\\b`).test(p.title) || rowOfPr.get(p.number)?.row.issues.includes(i)));
  // `No more than two of this project's rows run at once`: what already uses it up, beside `id`.
  const atMost = (id: RowId, starting: RowId[] = []): string | undefined => {
    for (const rule of me.page.order) {
      if (rule.kind !== 'at-most') continue;
      const under = (x: RowId) => !rule.rows.length || partsOf(x).some((part) => rule.rows.includes(part));
      const live = [...new Set([...[...states.keys()].filter((x) => partsOf(x).some(busy)), ...starting])].filter((x) => x !== id && under(x));
      if (under(id) && live.length >= rule.most) return `no more than ${rule.most} of this project's rows at once, and ${live.map((b) => `PR-${b}`).join(', ')} ${live.length === 1 ? 'comes' : 'come'} first`;
    }
    return undefined;
  };

  // Files held by in-flight rows (not yet a PR): their Hotspot names.
  const rowHotspotHolders = new Map<string, string[]>();
  for (const c of all)
    for (const r of c.page.rows) {
      if (!r.id) continue;
      const l = launchFor(c, r);
      const bucket = l?.session ? input.sessions[l.session] : undefined;
      const claimed = r.issues.some((i) => claimByIssue.has(i));
      const prs = prsOf.get(c.alias)!.get(r.id) ?? [];
      const alive = bucket === 'working' || (asksPm(l) && !prs.some((p) => p.state === 'merged'));
      // Its PR may not have touched every file its note names yet, so those stay its own.
      const open = prs.find((p) => reserving.includes(p));
      if (alive || claimed || open)
        for (const h of r.hotspots) if (!open?.files?.some((f) => sameFile(f, h))) rowHotspotHolders.set(h, [...(rowHotspotHolders.get(h) ?? []), labelRow(c, me, r.id)]);
    }

  const rankOf = (id: RowId) => {
    let best = Infinity;
    me.page.paths.forEach((p, i) => {
      for (const part of partsOf(id)) {
        const at = p.steps.indexOf(part);
        if (at >= 0) best = Math.min(best, i * 1000 + at);
      }
    });
    return best;
  };

  // Words the page's own rules put in no form (rules.ts) could be about any row, so they hold
  // every one, a picked one too. With nothing left to start they hold nothing worth saying.
  if ([...states.values()].some((x) => x.kind === 'none')) {
    const rewrite = 'dispatch rewrites it in its closed form, with the same meaning';
    for (const r of me.page.order) if (r.kind === 'unread') unread.push(`an order rule on the page: "${plainText(r.text).slice(0, 160)}" (${rewrite})`);
    if (me.page.doneMeansUnread) unread.push(`the page's Done means (rows): line, at "${plainText(me.page.doneMeansUnread).slice(0, 90)}" (${rewrite})`);
    const free = new Set(me.page.rows.filter((r) => r.id && states.get(r.id)?.kind === 'none').flatMap((r) => r.issues));
    for (const r of me.page.order) if (r.kind === 'one-at-a-time') r.issues.forEach((i) => free.add(i));
    const old = input.claims.filter((c) => liveClaim(c, now, input.prs, input.sessions) === 'unread' && [c.issue, input.issues[c.issue]?.parentId].some((i) => !!i && free.has(i)));
    if (old.length) unread.push(askWhatOf(old.map((c) => `${c.session} (its claim on ${c.issue})`)));
    // A session that ended before it reported anything looks the same as one that stopped with a
    // question, unless its wakes are in the facts.
    const mute = me.page.rows.flatMap((r) => {
      const its = r.id && states.get(r.id)?.kind === 'none' ? launchesFor(me, r) : [];
      return [...new Set(its.filter((l) => l.session && /^(?:completed|failed)$/.test(input.sessions[l.session] ?? '')).map((l) => `${l.session} (PR-${r.id})`))];
    });
    if (!input.wakes && mute.length) unread.push(`whether these sessions stopped with a question before they ended: ${mute.join(', ')} (the \`wakes\` fact, an empty list if none sent one)`);
  }

  const verdicts: Verdict[] = [];
  const settle: Settle[] = [];
  const { misfiled, parts, tries } = matches.get(me.alias)!;
  // The rows not merged yet that wait for this one, by its number, its place in a chain or its issue.
  const waitingFor = (row: PageRow) =>
    me.page.rows.filter((r) => r.id && r !== row && states.get(r.id)?.kind !== 'merged' && (waitsFor(me.page, r, input.issues).rows.some((x) => partsOf(row.id).includes(x)) || r.after.some((a) => a.kind !== 'satisfied' && idsIn(a.text).some((i) => row.issues.includes(i))))).map((r) => `PR-${r.id}`);
  const partsOfRow = (id: RowId) => parts.get(id)!.map((n) => `#${n}`).join(', ');
  const isOverRow = (r: PageRow) => r.issues.length > 0 && r.issues.every((i) => CLOSED.test(input.issues[i]?.state ?? ''));
  // Put once for a wait that After and the issue's own `blocked by` both name.
  const ask = (row: PageRow, what: string) => void (states.get(row.id)?.kind === 'none' && !settle.some((s) => s.row === row.id && s.what === what) && settle.push({ row: row.id, what }));
  const issueRows = new Map<string, RowId[]>();
  for (const r of me.page.rows.filter((r) => r.id && states.get(r.id)?.kind !== 'merged'))
    for (const i of r.issues) issueRows.set(i, [...(issueRows.get(i) ?? []), r.id]);

  const onPathSet = new Set(me.page.doneMeans ?? []);
  const ownLaunches = (row: PageRow) => launchesOf(input.launches, me.alias, row, me.page);
  const goOf = (row: PageRow) => goFor(input.go!, row, ownLaunches(row));
  const uncovered = (row: PageRow, onPath: boolean): Omit<GoHeld, 'row'> | undefined =>
    input.picks?.[row.id] ? undefined : input.out?.includes(row.id) ? { why: 'you left it out', by: 'out' } : !input.go ? { why: 'no go', by: 'you' } : onPath ? whyNotCovered(goOf(row), row) : { why: 'it is off the Done means path', by: 'you' };
  for (const row of me.page.rows) {
    const issue = row.issues[0];
    // Every issue on the row is read (adversarial pass 1, B3).
    const facts = row.issues.map((i) => input.issues[i]);
    const gate = gateOf(row, { labels: [...new Set(facts.flatMap((f) => f?.labels ?? []))] });
    const state = row.id ? states.get(row.id)! : ({ kind: 'none' } as RowState);
    const onPath = !!row.id && partsOf(row.id).some((p) => onPathSet.has(p));
    const onPm = row.issues.filter((i) => input.issues[i]?.labels?.includes(WAITING_ON_PM));
    const v: Verdict = {
      row: row.id,
      issue,
      what: row.what,
      state,
      ready: false,
      reasons: [],
      holds: [],
      flags: [],
      gate,
      rank: row.id ? rankOf(row.id) : Infinity,
      // A kept row that stops on a fork its plan finds is not forecast here (CUL-2995): only
      // the gate's own plan go, a merge gate or a migration is known before launch.
      // A session that researches or designs brings its work to the PM before it merges (step 5).
      waitsOnPmIfLaunched: gate.planGated.length > 0 || !!row.mergeGate || gate.migration || gate.mode === 'DISCOVERY',
      writesProduction: noteWritesProduction(row, lib),
      onPath,
      onPm,
      // An off-path row is never on a go (D1 rule 4), so it costs a pick until it has one.
      asks: asksOf(row, gate, {
        covered: !!row.id && !uncovered(row, onPath),
        rulings: onPm.length,
        productionLib: lib,
      }),
    };
    verdicts.push(v);
    // Its own number is what a go, a merge and every After name it by, so the list waits for it. One
    // whose issue is closed is over, and is asked about only where another row waits for it.
    const isOver = isOverRow(row);
    // Where another row that is not over has its number too, what waits for it waits for that one.
    const shared = me.page.rows.some((o) => !isOverRow(o) && partsOf(o.id).some((x) => partsOf(row.id).includes(x)));
    const waiting = isOver && row.unreadable && row.id && !shared ? waitingFor(row) : [];
    if (row.unreadable && state.kind !== 'merged' && (!isOver || waiting.length)) settle.push({ ...(row.id ? { row: row.id } : {}), what: `the page's row "${row.cell}"${issue ? ` (${issue})` : ''}: ${row.unreadable}. ${cellAdvice(row, waiting)}`, beforeOffer: true });
    if (!row.id) {
      v.reasons.push(row.unreadable ?? `no PR number (${row.cell || '—'})`);
      continue;
    }
    if (state.kind === 'merged') continue;
    const over = state.kind === 'none' ? row.issues.find((i) => CLOSED.test(input.issues[i]?.state ?? '')) : undefined;
    // One of its pull requests was taken back after the last one merged, and that one may be all of it.
    const stands = row.twice ? undefined : (myPrs.get(row.id) ?? []).find((p) => p.state === 'merged');
    if (over) v.closed = `${over} is ${input.issues[over].state} with ${parts.has(row.id) ? `${parts.get(row.id)!.length > 1 ? 'parts' : 'a part'} of the row merged (${partsOfRow(row.id)})` : stands ? `#${lastWord(myPrs.get(row.id)!).back!.number} rolled back since #${stands.number} merged` : 'nothing merged'}`;
    if (row.unreadable) v.reasons.push(row.unreadable);
    const other = state.kind === 'none' ? misfiled.get(row.id) : undefined;
    if (other) {
      v.reasons.push(`#${other.pr.number} is filed under its number and names ${other.names}, not ${row.issues.join(', ')}`);
      settle.push({ row: row.id, what: `#${other.pr.number} is filed under PR-${row.id} (${row.issues.join(', ')}, ${facts.every(Boolean) ? 'still open' : 'not read'}) and names ${other.names}: put the tick or the number right on the page` });
    }
    if (state.kind === 'open' || state.kind === 'parked') {
      const adds = migrationsIn(input.prs.find((p) => p.number === state.pr)?.files).filter((m) => !applied.has(m.name)).map((m) => m.number);
      if (adds.length) v.applies = adds;
    }
    if (state.kind === 'open' || state.kind === 'parked') v.reasons.push(`an open PR: #${state.pr}${state.kind === 'parked' ? ' (parked)' : ''}`);
    if (state.kind === 'running') v.reasons.push(state.onYou ? `waiting for your answer in its session (${state.onYou}, since ${state.since})` : `running since ${state.since}`);
    const started = state.kind === 'none' ? launchFor(me, row) : undefined;
    // A try of its own that landed a part did not end with nothing. A part somebody else merged says
    // nothing of the row's tries, nor does one from before the last of them.
    const landed = (at: string, branch?: string) => (tries.get(row.id) ?? []).some((p) => p.headRef === branch || ms(p.mergedAt ?? p.createdAt) > ms(at));
    if (started?.session && !input.sessions[started.session]) v.reasons.push(`started ${started.at} in ${started.session}, and what that session is doing was not read`);
    else if (started && !landed(started.at, started.branch)) v.before = started.session ?? 'a session its update does not name';
    const shut = state.kind === 'none' ? (myPrs.get(row.id) ?? []).find((p) => p.state === 'closed' && !undone.has(p.number) && !landed(p.closedAt ?? p.updatedAt ?? p.createdAt)) : undefined;
    if (shut) v.before ??= `#${shut.number}`;
    const { back } = lastWord(myPrs.get(row.id) ?? []);
    // Its session's prompt says so (step 5), since that may have been the whole of it.
    if (parts.has(row.id)) {
      v.partly = partsOfRow(row.id);
      v.flags.push(`a part of it has merged: ${v.partly}`);
    }
    if (state.kind === 'none' && back) v.flags.push(`#${back.number} was rolled back${undone.get(back.number)?.why ? ` (${undone.get(back.number)!.why})` : ''}`);
    const shipped = row.shippedTitle ? `"${row.shippedTitle}") and no merged PR has that title` : row.shippedNumber && `#${row.shippedNumber}) and no merged PR has that number`;
    // One filed under its number is in the facts, and is said above as what it is.
    if (shipped && !other && !(myPrs.get(row.id) ?? []).some((p) => p.state === 'open' || undone.has(p.number))) v.reasons.push(`unmatched: the page says shipped (${shipped}`);

    for (const a of row.after) holdFor(a, v, { merged: mergedRow, isRow: (x) => !!rowOfPart(x), issues: input.issues, undone: issueUndone, unbuilt: (i) => unbuilt(i, row), isRowWork: (i) => carriedBy(i, row).length > 0, settle: (what) => ask(row, what) });

    for (const rule of me.page.order) {
      if (rule.kind === 'unread') continue; // held whole, above
      const mine = partsOf(row.id).filter((x) => rule.rows.includes(x));
      if (!mine.length) continue;
      if (rule.kind === 'chain') {
        const first = Math.min(...mine.map((x) => rule.rows.indexOf(x)));
        const before = rule.rows.slice(0, first).filter((x) => !mergedRow(x));
        if (before.length) v.reasons.push(`after ${before.map((b) => `PR-${b}`).join(', ')} in "${firstWords(rule.text)}" (strictly in order)`);
      } else if (rule.kind === 'one-at-a-time') {
        const live = [...rule.rows.filter((x) => !mine.includes(x) && busy(x)).map((b) => `PR-${b}`), ...rule.issues.filter(issueBusy)];
        if (live.length) v.reasons.push(`one at a time with ${live.join(', ')}, which is in flight`);
      }
    }
    const capped = state.kind === 'none' ? atMost(row.id) : undefined;
    if (capped) v.reasons.push(capped);

    for (const i of row.issues) {
      const c = claimByIssue.get(i);
      if (c && state.kind !== 'open') v.reasons.push(`a live claim on ${i} (${c.branch}, ${c.at})`);
      const f = input.issues[i];
      // A blocker After already names is the same gate written twice (CUL-1621 asks for
      // both); counting it again makes ruling it "free 0" rows (CUL-2249).
      for (const b of f?.blockedBy ?? []) {
        if (v.holds.some((h) => issueOfKey(h.key) === b.id)) continue;
        if (b.open) {
          v.reasons.push(`its issue waits: ${i} is blocked by ${b.id}`);
          v.holds.push({ key: b.id, kind: b.waitingOnPm ? 'waits' : 'work', text: `${b.id} (blocks ${i})` });
        } else if (input.issues[b.id]?.state === 'Done') {
          // Its row has not landed, or the merge that closed it was undone (holdFor).
          const back = issueUndone(b.id);
          const on = unbuilt(b.id, row);
          const says = on?.why ?? (back ? undoneOn(b.id, back) : undefined);
          if (says && !v.reasons.includes(says)) v.reasons.push(says);
          if (on?.look && !back) ask(row, on.look);
        }
      }
      if (f?.waits) {
        v.reasons.push(`its issue says it waits: "${f.waits}"`);
        v.holds.push({ key: `${i} waits`, kind: 'work', text: `${i} says "${f.waits}"` });
        const over = [...new Set(f.waits.match(/#\d+\b|\bCUL-\d+\b/g))].filter((x) => x !== i && (x.startsWith('#') ? input.prs.some((p) => p.state === 'merged' && p.number === Number(x.slice(1))) : input.issues[x]?.state === 'Done' && !issueUndone(x)));
        if (over.length && state.kind === 'none') settle.push({ row: row.id, what: `${i} says "${f.waits}", and ${over.join(' and ')} ${over.length === 1 ? 'has' : 'have'} landed: if that was the wait, take \`waits\` off; if not, say in it what is left` });
      }
    }

    // Hotspots and migration numbers, repo-wide.
    const ownPrs = new Set((myPrs.get(row.id) ?? []).map((p) => `#${p.number}`));
    for (const h of row.hotspots) {
      const holders = [
        ...[...fileHolders, ...rowHotspotHolders].filter(([f]) => sameFile(f, h)).flatMap(([, hs]) => hs).filter((x) => x !== labelRow(me, me, row.id)),
      ].filter((x) => !ownPrs.has(x.split(' ')[0]));
      if (holders.length) v.reasons.push(`hotspot ${h} is held by ${[...new Set(holders)].join(', ')}`);
    }
    if (state.kind === 'open' || state.kind === 'parked') {
      for (const c of clashes)
        for (const r of c.renumbers)
          if (r.startsWith(`#${state.pr} `) || r === `#${state.pr}`) v.reasons.push(`migration ${c.number} clashes with ${c.keeps}; #${state.pr} renumbers to ${nextMigration}`);
    }

    // Sub-issue need: the issue is also another unmerged row's issue.
    if (row.issues.some((i) => (issueRows.get(i) ?? []).some((x) => x !== row.id))) v.flags.push('needs a sub-issue');
    if (gate.migration) v.flags.push('migration');
    if (row.mergeGate) v.flags.push(`merge gate: ${row.mergeGate}`);
    if (gate.privileged.length) v.flags.push(`its note says ${gate.privileged.join(', ')}`);
  }

  // ---- the sort and the two alarms (CUL-1872) ------------------------------------------
  const rowIssues = new Map<string, RowId>();
  for (const r of me.page.rows) if (r.id) for (const i of r.issues) rowIssues.set(i, r.id);
  // A migration only in an open PR is the one migration that can be shown unapplied.
  const unmergedMigrations = input.prs
    .filter((p) => p.state === 'open')
    .flatMap((p) => migrationsIn(p.files).map((m) => m.file))
    .filter((f) => !input.mainMigrations.some((x) => x.endsWith(f.replace(/^supabase\/migrations\//, ''))));
  const darkCtx = {
    appConfig: input.appConfig,
    appliedMigrations: input.appliedMigrations,
    mainMigrations: input.mainMigrations,
    unmergedMigrations,
    allowlistKeys: input.allowlistKeys,
    ownAccounts: input.ownAccounts,
  };
  // The core, and how far it has come (wave.ts, CUL-3386).
  const core = coreOf(me.page, (r) => {
    const on = waitsFor(me.page, r, input.issues);
    return [...on.rows, ...me.page.rows.filter((o) => o.id && o.issues.some((x) => on.issues.includes(x))).flatMap((o) => partsOf(o.id))];
  }, Object.values(input.goLives ?? {}));
  const coreLeft = core.rows.filter((r) => !mergedRow(r));
  // The rows one waits for, straight or through another, on the path or off it.
  const reached = (id: RowId) => {
    const seen = new Set<RowId>();
    const todo = me.page.rows.filter((r) => r.id === id);
    for (let n = 0; n < todo.length; n++) {
      const on = waitsFor(me.page, todo[n], input.issues);
      for (const o of me.page.rows) if (o.id && o.id !== id && !seen.has(o.id) && (partsOf(o.id).some((x) => on.rows.includes(x)) || o.issues.some((x) => on.issues.includes(x)))) todo.push((seen.add(o.id), o));
    }
    return seen;
  };
  const sort = input.findings
    ? sortFindings({
        now: input.now,
        page: me.page,
        candidates: input.findings,
        ...darkCtx,
        core: { open: coreLeft.length > 0, last: coreLeft.at(-1), ship: core.ship },
        goLives: input.goLives,
        issueStates: Object.fromEntries(Object.entries(input.issues).map(([k, f]) => [k, f.state])),
        rowIssues,
        rowState: (r) => (mergedRow(r) ? 'merged' : 'unmerged'),
        claimed: new Set(claims.map((c) => c.issue)),
        lastRun: input.lastRun,
        index: input.index,
      })
    : undefined;
  const liveHarm = new Set<string>([
    ...Object.entries(input.issues).filter(([, f]) => f.labels?.includes(LIVE_HARM)).map(([k]) => k),
    ...(input.findings ?? []).filter((c) => c.labels.includes(LIVE_HARM)).map((c) => c.id),
    ...(sort?.sorted ?? []).filter((x) => x.door === 1 || x.door === 2).map((x) => x.id),
  ]);
  // One entry per id: an issue in both lists keeps the finding's relations, and the issue
  // fact fills only what the finding lacks.
  const byId = new Map<string, FollowUpFact>();
  for (const [id, f] of Object.entries(input.issues)) if (f.createdAt) byId.set(id, { id, createdAt: f.createdAt, parentId: f.parentId, part: true });
  for (const c of input.findings ?? []) {
    const prior = byId.get(c.id);
    byId.set(c.id, { id: c.id, createdAt: c.createdAt, parentId: c.parentId ?? prior?.parentId, blocks: c.blocks, relatedTo: c.relatedTo, part: !!(c.parentId ?? prior?.parentId) && !isFinding(c) });
  }
  const followUps = [...byId.values()];
  // The forecast counts every door-3 finding under a root, offered or covered (a Skipped or
  // Waiting on PM one is still a row the feature will cost), but never a row's own issue.
  const door3 = [
    ...(sort?.noRow ?? []).map((n) => ({ id: n.id, blocks: n.blocks })),
    ...(sort?.sorted ?? []).filter((x) => x.door === 'covered' && x.blocksRow && !rowIssueSet.has(x.id)).map((x) => ({ id: x.id, blocks: x.blocksRow! })),
  ];
  const alarmRowState = (r: RowId): 'merged' | 'unlaunched' | 'launched' => {
    const k = states.get(r)?.kind;
    return k === 'merged' ? 'merged' : k === 'none' ? 'unlaunched' : 'launched';
  };
  const alarms = findAlarms({
    now: input.now,
    page: me.page,
    roots: input.roots ?? [],
    followUps,
    door3,
    rowState: alarmRowState,
    liveHarm,
    liveOf: (facts) => liveReasons(facts, darkCtx),
    rowOutputs: input.rowOutputs,
  });
  // CUL-2992: the class stop is a third alarm, and the per-row cap a count the wake reads.
  alarms.push(
    ...classStops({
      page: me.page,
      findings: input.findings ?? [],
      classRulings: input.classRulings,
      // A third issue of one class waits for its design brief in the wave too.
      door3: [...door3, ...(sort?.sorted ?? []).filter((x) => x.door === 'wave').map((x) => ({ id: x.id, blocks: coreLeft.at(-1) ?? core.rows.at(-1) ?? '' }))],
      rowState: alarmRowState,
      liveHarm,
    }),
  );
  const harm = new Set((sort?.sorted ?? []).filter((x) => x.harm).map((x) => x.id));
  const findingsByRow = findingsPerRow({ alias: me.alias, launches: input.launches, page: me.page, findings: input.findings ?? [],
    harm,
    liveHarm: new Set([...liveHarm, ...Object.entries(input.issues).filter(([, f]) => hasSafetyLabel(f.labels ?? [])).map(([k]) => k)]),
  });
  const alarmHeld: Record<string, string> = {};
  for (const a of alarms) {
    for (const r of a.holdsRows) verdicts.find((v) => v.row === r)?.reasons.push(a.reason);
    for (const c of a.holdsCandidates) alarmHeld[c] = a.reason;
  }

  // ---- the wave (CUL-3386) ---------------------------------------------------------------
  const byIssue = new Map((input.findings ?? []).map((c) => [c.id, c]));
  const noRowOf = (l: Launch) => l.project === me.alias && !me.page.rows.some((r) => names(l, r) || r.issues.includes(l.issue));
  const ownFixes = input.launches.filter((l) => l.issue && noRowOf(l));
  const openPrOf = (id: string) => input.prs.find((p) => p.state === 'open' && (new RegExp(`\\b${id}\\b`).test(p.title) || ownFixes.some((l) => l.issue === id && l.branch === p.headRef)));
  const heldFix = (c: Candidate): { why: string } | undefined => {
    const f = input.issues[c.id];
    if (!f?.labels || !f.blockedBy) return { why: `${f ? 'its labels and what blocks it were' : 'its issue was'} not read (add it to \`issues\`, with \`labels\` and \`blockedBy\`)` };
    const on = f.blockedBy.filter((b) => b.open).map((b) => b.id);
    const loop = me.page.rows.find((r) => core.ship.includes(r.id) && r.issues.some((x) => on.includes(x)));
    if (loop) return { why: `it waits for ${on.join(', ')}, and PR-${loop.id}, which that is, waits for the wave: take that relation off, or ask the PM to leave it out` };
    if (on.length) return { why: `it waits for ${on.join(', ')}` };
    if (f.waits) return { why: `its issue says it waits: "${f.waits}"` };
    if (alarmHeld[c.id]) return { why: alarmHeld[c.id] };
    const file = pathsIn(`${c.title} ${c.description}`).find((x) => fileHolders.has(x));
    return file ? { why: `${file} is held by ${fileHolders.get(file)!.join(', ')}` } : undefined;
  };
  const landed = coreLeft.length ? [] : core.rows.map((r) => states.get(r)).flatMap((x) => (x?.kind === 'merged' ? input.prs.filter((p) => p.number === x.pr).map(mergedAt) : []));
  // Every issue a core row waits for, straight or through another: the row cannot start before it is fixed.
  const heldBy = new Map<string, RowId[]>();
  for (const id of coreLeft) {
    const r = me.page.rows.find((x) => x.id === id)!;
    const todo = [r, ...me.page.rows.filter((x) => reached(id).has(x.id) && !mergedRow(x.id))].flatMap((x) => [...x.issues, ...waitsFor(me.page, x, input.issues).issues]);
    for (let n = 0; n < todo.length; n++)
      for (const x of [...(input.issues[todo[n]]?.blockedBy ?? []).filter((b) => b.open).map((b) => b.id), ...(input.findings ?? []).filter((c) => c.open && c.blocks?.includes(todo[n])).map((c) => c.id)]) if (!todo.includes(x)) todo.push(x);
    for (const x of todo) heldBy.set(x, [...(heldBy.get(x) ?? []), id]);
  }
  // The fix of a find, taken back since: by its number, or by the branch it was launched on.
  const undoneFix = (id: string): { pr: number; at: string } | undefined => {
    const n = issueUndone(id) ?? given.prs.filter((p) => undone.has(p.number) && ownFixes.some((l) => l.issue === id && l.branch === p.headRef)).map((p) => p.number).sort((a, b) => b - a)[0];
    const pr = given.prs.find((p) => p.number === n);
    return pr && { pr: pr.number, at: new Date(undoneAt(pr)).toISOString() };
  };
  // One of this project's that says neither which row nor which issue it was: nobody could name what came back.
  const stray = given.prs.filter((p) => undone.has(p.number) && !rowOfPr.has(p.number) && !/\bCUL-\d+\b|\bPR-\d/.test(p.title) && (opensWith(p.title, me.alias) || p.headRef.startsWith(`claude/${me.slug}-`)) && !ownFixes.some((l) => l.branch === p.headRef));
  const wave = input.findings
    ? waveOf({
        page: me.page, core, merged: mergedRow, landedAt: landed.length ? new Date(Math.max(...landed)).toISOString() : undefined, tried: input.tried, triedFirst: input.triedFirst,
        candidates: input.findings, sorted: sort!.sorted, launches: ownFixes,
        going: (id) => claimByIssue.has(id) || !!openPrOf(id) || ownFixes.some((l) => l.issue === id && isAlive(input.sessions[l.session ?? ''])),
        held: heldFix, ahead: (c) => reachesOwners(c, darkCtx), holdsCore: (id) => heldBy.get(id) ?? [], undone: undoneFix, isGoLive: (id) => Object.values(input.goLives ?? {}).includes(id),
        before: (id) => [...reached(id)], answers: (id) => !!input.issues[id]?.labels?.includes(WAITING_ON_PM),
      })
    : undefined;
  // The project does not ship past its wave. Somebody has to have read the finds to say it is over.
  const shipWait = wave ? shipHold(wave) : 'the wave: what is left to fix was not read (`findings`)';
  // Their yes to ship with a find open answers the relation that ties it to the go-live.
  for (const v of verdicts) if (wave?.agreed.length && core.ship.includes(v.row)) {
    const isAgreed = (id: string) => wave.agreed.includes(id);
    v.reasons = v.reasons.filter((r) => !isAgreed(/^its issue waits: \S+ is blocked by (CUL-\d+)$/.exec(r)?.[1] ?? ''));
    v.holds = v.holds.filter((h) => !isAgreed(h.key));
  }
  if (input.findings && !core.sure) {
    settle.push({ what: `nothing certain says which row ships the project${core.ship.length ? ` (${core.ship.map((r) => `PR-${r}`).join(', ')} read${core.ship.length === 1 ? 's' : ''} like it)` : ''}: write \`Ships at (row): <NN>\` on the page, the first row that puts it in front of owners, or \`Ships at (row): none\` where no row does` });
    // Any row may be it, so none goes past an open find on a guess: every title list has missed one.
    if (wave!.pending) for (const v of verdicts) if (v.row && v.state.kind === 'none') v.reasons.push('a "Ships at (row):" line on the page: finds are open, and this may be the row that ships it');
  }
  if (stray.length && input.findings) {
    settle.push({ what: `${stray.map((p) => `#${p.number}`).join(', ')} was rolled back and names no issue: put its CUL number in the pull request's title, so what it fixed is a find again` });
    for (const v of verdicts) if (core.ship.includes(v.row) && v.state.kind === 'none') v.reasons.push(`the wave: ${stray.map((p) => `#${p.number}`).join(', ')} was rolled back, and what it fixed is not known`);
  }
  if (core.clash) settle.push({ what: `the page's Ships at (row): line leaves out ${core.clash.map((r) => `PR-${r}`).join(', ')}, which is a go-live by its issue or its own words, so it counts as the ship step all the same: put the line right` });
  if (shipWait) for (const v of verdicts) if (v.row && core.ship.includes(v.row) && v.state.kind === 'none') v.reasons.push(shipWait);
  if (me.page.shipsAtUnread || (me.page.shipsAt?.length && !core.from?.startsWith('page') && !core.clash)) settle.push({ what: `the page's Ships at (row): line ("${me.page.shipsAtUnread ?? me.page.shipsAt?.join(', ')}") names no row on the page, so nothing certain says which one ships it` });

  // Sub-limits hold an otherwise ready row; a row that will wait on the PM, write
  // production or add a migration is checked against what is already in flight plus the
  // rows starting ahead of it. Rows the PM picked take the slots first, then those their go covers;
  // one they paused since takes none from a row that can start.
  const turn = (v: Verdict) => {
    const pick = input.picks?.[v.row];
    return !pick || pick.paused ? 2 : pick.fresh ? 0 : 1;
  };
  const candidates = verdicts.filter((v) => v.row && v.state.kind !== 'merged' && !v.reasons.length).sort((a, b) => turn(a) - turn(b) || a.rank - b.rank || order(me, a.row) - order(me, b.row));
  const used = { ...subLimits };
  const launch: RowId[] = [];
  const goHeld: GoHeld[] = [];
  const proposal: RowId[] = [];
  const overCap: RowId[] = [];
  const pageRow = (id: RowId) => me.page.rows.find((r) => r.id === id)!;
  const ended = { sessions: input.sessions, prs: input.prs, wakes: input.wakes };
  // The branch step 7 makes, `claude/<slug>-pr07-12261430`: its minute is UTC, and carries no year.
  const madeBranch = new RegExp(`^claude/(?:${me.slug}|${me.nameSlug})-pr(\\d{2}[a-z]?)-(\\d{2})(\\d{2})(\\d{2})(\\d{2})`);
  const madeAt = ([, , mo, d, h, mi]: RegExpExecArray) => {
    const at = ms(`${input.now.slice(0, 4)}-${mo}-${d}T${h}:${mi}:00Z`);
    return at > now + DAY ? at - 365 * DAY : at;
  };
  // Why a ready row that the go covers, or the PM picked, still does not start, and whose move it
  // is. A pick newer than everything about the row settles what only the PM can.
  const heldUnder = (v: Verdict): GoHeld | undefined => {
    const row = pageRow(v.row);
    const pick = input.picks?.[v.row];
    const not = uncovered(row, v.onPath);
    // Its issue is closed with nothing merged, so no word of the PM's could start it (below).
    if (not && !(v.closed && not.by === 'you')) return { row: v.row, ...not };
    if (!row.issues.length) return { row: v.row, why: 'it names no issue', by: 'dispatch' };
    for (const i of row.issues) {
      const f = input.issues[i];
      if (!f?.labels || !f.blockedBy) return { row: v.row, why: f ? `${i}'s labels and what blocks it were not read (its \`labels\` and \`blockedBy\`, an empty list for none)` : `${i} was not read`, by: 'dispatch' };
      // The session that got what was left can find that nothing was, and closes the issue (step 5's prompt).
      // One that was canceled was the PM's to cancel, so nobody is told to open it again, nor one that
      // is done beside another issue of the row that is not.
      const its = myPrs.get(v.row) ?? [];
      const only = row.issues.every((x) => input.issues[x]?.state === 'Done') ? parts.get(row.id)?.[0] ?? its.find((p) => p.state === 'merged')?.number : undefined;
      const gone = input.prs.filter((p) => p.number === only).flatMap((p) => goneSince(row, its, p)).map((p) => `#${p.number} undone`);
      const settled = only === row.shippedNumber && !gone.length ? 'close or unlink the part of it that is open' : `write "✓ #${only}${gone.length ? ` (${gone.join(', ')})` : ''}" beside its number`;
      if (CLOSED.test(f.state)) return { row: v.row, why: `${v.closed}${only ? `; if ${v.partly ? 'that' : `#${only}`} was all of it, ${settled}, and if a merge closed it too early, open its issue again` : ''}`, by: 'dispatch' };
      if (f.labels?.includes(WAITING_ON_PM) && !pick) return { row: v.row, why: `${i} waits for your answer`, by: 'you' };
    }
    const gaps = noteGaps(row, v.gate, v.onPath);
    if (gaps.length) return { row: v.row, why: gaps.join('; '), by: 'dispatch' };
    // A merge that was undone, or a PR that was closed, since the PM's word is news to them.
    const { back } = lastWord(myPrs.get(v.row) ?? []);
    if (back && !(pick && !(undoneAt(back) > ms(pick.at)))) return { row: v.row, why: v.flags.find((x) => ROLLED_BACK.test(x))!, by: 'you' };
    const since = pick?.at ?? goOf(row).listedAt;
    const shut = (myPrs.get(v.row) ?? []).find((p) => p.state === 'closed' && !undone.has(p.number) && ms(p.closedAt ?? p.updatedAt ?? p.createdAt) > ms(since));
    if (shut) return { row: v.row, why: `its PR #${shut.number} was closed without merging`, by: 'you' };
    const lone = (input.branches ?? []).find((b) => {
      const m = madeBranch.exec(b);
      return !!m && partsOf(v.row).includes(normRow(m[1])) && madeAt(m) > ms(since) && !input.launches.some((l) => l.branch === b) && !input.claims.some((c) => c.branch === b) && !input.prs.some((x) => x.headRef === b);
    });
    if (lone) return { row: v.row, why: `${lone} is on the remote with no launch, claim or PR beside it, so somebody may have started it (find its session, and add it to \`launches\`)`, by: 'dispatch' };
    if (pick) return undefined;
    const own = ownLaunches(row);
    // Its own session landed a part of it and is done. Whether the rest starts is the PM's word, and with
    // no part left open somebody says first whether there is a rest.
    if (own.length && parts.has(row.id) && endOf(own[0], ended) === 'landed') {
      if (!partOpen(row)) return { row: v.row, why: `nothing that was read is left of it (${v.partly} merged), and ${row.issues[0]} is still open; if that was all of it, close ${row.issues[0]} and write "✓ #${parts.get(row.id)![0]}" beside its number, and if not, file what is left as a part of it`, by: 'dispatch' };
      // A go typed on a list from before that merge did not say so (go.ts, whyNotAgain).
      return ms(own[0].at) > ms(goOf(row).listedAt) ? { row: v.row, why: `only a part of it has merged (${v.partly}), and the session that built it is done`, by: 'you' } : undefined;
    }
    const again = whyNotAgain(goOf(row), own, ended);
    return again ? { row: v.row, ...again } : undefined;
  };
  // Two rows starting in one run have no claim or PR yet for the holds above to read.
  const besideStarting = (v: Verdict): string | undefined => {
    const row = pageRow(v.row);
    for (const id of launch) {
      const file = row.hotspots.find((h) => pageRow(id).hotspots.some((o) => sameFile(o, h)));
      if (file) return `hotspot ${file} goes to PR-${id}, which starts first`;
      if (me.page.order.some((r) => r.kind === 'one-at-a-time' && partsOf(id).some((x) => r.rows.includes(x)) && partsOf(v.row).some((x) => r.rows.includes(x)))) return `one at a time with PR-${id}, which starts first`;
    }
    return atMost(v.row, launch);
  };
  const take = (v: Verdict, into: RowId[]) => {
    const beside = besideStarting(v);
    if (beside) v.reasons.push(beside);
    if (v.waitsOnPmIfLaunched && used.waitingOnPm >= SUB_LIMITS.waitingOnPm) v.reasons.push(`waiting on the PM: ${used.waitingOnPm} of ${SUB_LIMITS.waitingOnPm}`);
    if (v.writesProduction && used.writesProduction >= SUB_LIMITS.writesProduction) v.reasons.push(`writes production: ${used.writesProduction} of ${SUB_LIMITS.writesProduction}`);
    if (v.gate.migration && used.migrations >= SUB_LIMITS.migrations) v.reasons.push(`migrations: ${used.migrations} of ${SUB_LIMITS.migrations}`);
    if (v.reasons.length) return;
    v.ready = true;
    if (launch.length + proposal.length >= slots) {
      overCap.push(v.row);
      return;
    }
    into.push(v.row);
    if (v.waitsOnPmIfLaunched) used.waitingOnPm++;
    if (v.writesProduction) used.writesProduction++;
    if (v.gate.migration) used.migrations++;
  };
  const rest: Verdict[] = [];
  for (const v of candidates) {
    const asked = !!input.go || !!input.picks?.[v.row] || !!input.out?.includes(v.row);
    const held = asked ? heldUnder(v) : undefined;
    if (held) goHeld.push(held);
    if (asked && !held) take(v, launch);
    else rest.push(v);
  }
  for (const v of rest) {
    const held = goHeld.find((h) => h.row === v.row);
    // A row dispatch must finish first, or one the PM left out, is ready for a typed pick and
    // is not offered as one.
    if (held && held.by !== 'you') v.ready = true;
    else take(v, proposal);
  }

  // The wave takes the slots its rows left: nothing in it goes ahead of a row that can start.
  const waveStart: string[] = [];
  for (const x of wave?.ready ?? []) {
    if (launch.length + waveStart.length >= slots) break;
    const c = byIssue.get(x.id)!;
    const g = gateOf({ what: c.title, note: c.description, migration: /supabase\/migrations\//.test(c.description) }, { labels: c.labels });
    const asks = g.planGated.length > 0 || g.mode === 'DISCOVERY';
    const production = noteWritesProduction({ what: c.title, note: c.description, migration: g.migration } as PageRow, lib);
    if ((asks && used.waitingOnPm >= SUB_LIMITS.waitingOnPm) || (production && used.writesProduction >= SUB_LIMITS.writesProduction) || (g.migration && used.migrations >= SUB_LIMITS.migrations)) continue;
    // Two that name one file go one after the other.
    const files = pathsIn(`${c.title} ${c.description}`);
    if (waveStart.some((id) => pathsIn(`${byIssue.get(id)!.title} ${byIssue.get(id)!.description}`).some((f) => files.includes(f))) || launch.some((id) => pageRow(id).hotspots.some((h) => files.some((f) => sameFile(f, h))))) continue;
    waveStart.push(x.id);
    if (asks) used.waitingOnPm++;
    if (production) used.writesProduction++;
    if (g.migration) used.migrations++;
  }

  // ---- holds on the PM (step 3) ------------------------------------------------------
  type Tally = { key: string; text: string; rowsHeld: RowId[]; freesOutright: RowId[] };
  const pmMap = new Map<string, Tally>();
  const gateMap = new Map<string, Tally>();
  for (const v of verdicts.filter((x) => x.row && !x.ready && x.state.kind !== 'merged')) {
    for (const h of v.holds) {
      if (h.kind === 'work') continue;
      const target = h.kind === 'release' || h.kind === 'ga' ? gateMap : pmMap;
      const e = target.get(h.key) ?? { key: h.key, text: h.text, rowsHeld: [], freesOutright: [] };
      e.rowsHeld.push(v.row);
      // Frees outright: this hold is the row's only remaining reason.
      if (v.reasons.length === 1 && v.holds.length === 1) e.freesOutright.push(v.row);
      target.set(h.key, e);
    }
  }
  const doubled = me.page.rows.flatMap((r) => {
    if (!r.id || states.get(r.id)?.kind === 'merged') return [];
    const live = [...new Set(launchesOf(input.launches, me.alias, r, me.page).filter((l) => l.session && isAlive(input.sessions[l.session])).map((l) => l.session!))];
    return live.length > 1 ? [{ row: r.id, sessions: live }] : [];
  });
  // One off the path whose issue is closed is nobody's to start: "go 09" would start nothing.
  const needed = neededOffPath(me.page, input.issues, mergedRow);
  for (const n of needed) {
    const closed = verdicts.find((v) => v.row === n.row)?.closed;
    if (closed && !goHeld.some((h) => h.row === n.row && h.by === 'dispatch')) settle.push({ row: n.row, what: `${closed}, and ${n.by.map((r) => `PR-${r}`).join(', ')} ${n.by.length === 1 ? 'waits' : 'wait'} for it: put its line on the page right` });
  }
  const bestRank = (rows: RowId[]) => Math.min(...rows.map((r) => verdicts.find((v) => v.row === r)!.rank));
  const pmHolds = [...pmMap.values()].sort(
    (a, b) => b.freesOutright.length - a.freesOutright.length || b.rowsHeld.length - a.rowsHeld.length || bestRank(a.rowsHeld) - bestRank(b.rowsHeld),
  );

  return {
    alias: me.alias,
    slug: me.slug,
    nameSlug: me.nameSlug,
    page: me.page,
    verdicts,
    inFlight,
    parked,
    slots,
    arithmetic,
    subLimits,
    reservations: [...fileHolders.entries()].map(([file, holders]) => ({ file, holders })).sort((a, b) => a.file.localeCompare(b.file)),
    migrationNumbers,
    clashes,
    nextMigration,
    launch,
    goHeld,
    settle,
    needed,
    proposal,
    overCap,
    queue: input.pmQueue ? queueCount(input.pmQueue) : undefined,
    pmHolds,
    gateHolds: [...gateMap.values()].map(({ key, text, rowsHeld }) => ({ key, text, rowsHeld })),
    recommended: proposal.filter((r) => verdicts.find((v) => v.row === r)!.onPath),
    unread,
    doubled,
    sort,
    core,
    wave,
    waveStart,
    alarms,
    alarmHeld,
    findingsByRow,
  };
}

// What puts a number cell right, by what is wrong with it.
const cellAdvice = (row: PageRow, waiting: string[] = []): string =>
  /^\s*~~[^~]*~~\s*$/.test(row.cell) ? 'It is struck out: take the row out of the table, and off Done means'
  // Its issue is closed, so with no pull request to name it ended without one: a look, or a decision.
  : waiting.length ? `Write the pull request that shipped it beside the tick (\`✓ #1234\`), or, if it ended with none, take it out of what ${waiting.join(' and ')} waits for`
  : row.id && !row.twice ? 'Write the pull request that shipped it beside the tick (`✓ #1234`), or take the tick off'
  : 'Give it a number of its own, with nothing else in the cell';

// An action its issue's Done settles whole: `CUL-9`, `CUL-9 Q2`, `your yes on CUL-9`, `CUL-9 (your
// device check)`. Beside anything more ("your device check in two weeks") the rest still waits, and a
// tick ends it.
const ONE_WORD = '(?:device |phone )?(?:check|look|yes|pick|ruling|answer|call|word|go|choice|approval|reaction|review)';
const ONE_PM_THING = new RegExp(`^(?:your ${ONE_WORD} on )?CUL-\\d+(?: Q-?\\d+)?(?: \\((?:your|the|the PM['’]s) ${ONE_WORD}\\))?$`, 'i');

// The page's words for a question, less a `ruled` that says what has not happened yet.
export const questionIn = (text: string) => plainText(text).replace(/^(?:a |the )?ruling on /i, '').replace(/\s*\bruled\b/i, '').trim();

type HoldFacts = {
  merged: (id: RowId) => boolean;
  isRow: (id: RowId) => boolean;
  issues: Record<string, IssueFact>;
  undone: (issue: string) => number | undefined;
  unbuilt: (issue: string) => { why: string; look?: string } | undefined; // the rows whose work it is, none of them merged
  isRowWork: (issue: string) => boolean;
  settle: (what: string) => void; // dispatch's to put right, with no word from the PM
};

const undoneOn = (issue: string, pr: number) => `after ${issue}, and #${pr}, which closed it, was undone on main`;

function holdFor(a: AfterItem, v: Verdict, f: HoldFacts) {
  const unreadIssue = (id: string) => f.settle(`its After waits for ${id}, whose state was not read: add it to \`issues\``);
  const waitsFor = (on?: { why: string; look?: string }) => {
    if (on) v.reasons.push(on.why);
    if (on?.look) f.settle(on.look);
  };
  const landed = (id: string) => {
    const back = f.undone(id);
    waitsFor(back ? { why: undoneOn(id, back) } : f.unbuilt(id));
  };
  switch (a.kind) {
    case 'pr':
      if (f.merged(a.row)) return;
      if (f.isRow(a.row)) return void v.reasons.push(`after PR-${a.row}, not merged`);
      v.reasons.push(`after PR-${a.row}, which is no row of this page`);
      f.settle(`its After names PR-${a.row}, which is no row of this page: name the row, or the \`CUL-NNN merged\`, that ends it`);
      return;
    case 'satisfied':
      return;
    case 'issue-merged':
      if (f.issues[a.issue]?.state !== 'Done') {
        v.reasons.push(`after ${a.issue}, ${f.issues[a.issue] ? 'not done' : 'whose state was not read'}`);
        v.holds.push({ key: a.issue, kind: 'work', text: a.text });
        if (!f.issues[a.issue]) unreadIssue(a.issue);
      } else landed(a.issue);
      return;
    case 'release':
      v.reasons.push(`a release gate in After: "${a.text}" (move it to a Merge gate)`);
      v.holds.push({ key: a.text, kind: 'release', text: a.text });
      return;
    case 'ga':
      v.reasons.push(`a GA gate in After: "${a.text}" (move it to the build note)`);
      v.holds.push({ key: a.text, kind: 'ga', text: a.text });
      return;
    case 'ruling': {
      // Its issue is Done once every question on it is answered. An answer can change what the row
      // is, so somebody reads it and ticks the page: dispatch, and never the PM a second time.
      // `D3 ruled (CUL-7)`: the question has a name of its own, and the issue beside it holds it.
      const id = issueOfKey(a.key) ?? /\bCUL-\d+\b/.exec(plainText(a.text))?.[0];
      const done = !!id && f.issues[id]?.state === 'Done';
      v.reasons.push(`a ruling: "${a.text}"`);
      v.holds.push({ key: a.key, kind: done ? 'work' : 'ruling', text: `your answer to ${questionIn(a.text)}` });
      if (done) f.settle(`${id} is Done, and its After still waits for ${questionIn(a.text)}: read the answer there, and tick it (\`${plainText(a.text)} ✓\`)`);
      else if (id && !f.issues[id]) unreadIssue(id);
      return;
    }
    case 'pm': {
      const text = plainText(a.text);
      const id = issueOfKey(a.key) ?? /(?:\bon |\()(CUL-\d+)\b/.exec(text)?.[1];
      const done = !!id && f.issues[id]?.state === 'Done';
      // The issue alone is a wait for its work.
      if (done && text === id) return void landed(id);
      // Where that issue is a row's work, Done says it merged, and not that the PM has had their say:
      // `your device check (CUL-7)` begins there, and is theirs until it is ticked.
      const work = done && f.isRowWork(id);
      const early = work ? f.unbuilt(id) : undefined;
      if (early) return waitsFor(early);
      if (done && !work && ONE_PM_THING.test(text)) return;
      v.reasons.push(`a PM action: "${a.text}"`);
      // Asked on an issue that is Done (`U1 (CUL-7)`), so what the PM had to say is there, for
      // dispatch to read. `your check once CUL-7 ships` is not asked there: it is theirs from now on.
      const said = done && !work && !/\b(?:once|after|when|until|before)\b/i.test(text);
      v.holds.push({ key: a.key, kind: said ? 'work' : 'pm', text: said ? `your answer to ${text}` : text });
      if (said) f.settle(`${id} is Done, and its After still says "${text}": read the answer there, and once all of it holds, tick it (\`${text} ✓\`)`);
      else if (id && !f.issues[id]) unreadIssue(id);
      return;
    }
    default: {
      // A wait nothing here can see end: the PM's when it names them, else dispatch's to name.
      v.reasons.push(a.kind === 'partial' ? `a partial or conditional After: "${a.text}"` : a.kind === 'group' ? `a lane or group, not a PR: "${a.text}"` : `could not read After item "${a.text}"`);
      if (/\bPM\b/.test(a.text)) v.holds.push({ key: a.text, kind: 'pm', text: plainText(a.text) });
      else f.settle(`its After says "${plainText(a.text)}", which nothing here can see end: name the \`PR-NN\` or \`CUL-NNN merged\` that ends it`);
    }
  }
}

function labelRow(ctx: ProjectCtx, me: ProjectCtx, row: RowId): string {
  return ctx === me ? `PR-${row}` : `${ctx.alias} PR-${row}`;
}

function order(ctx: ProjectCtx, row: RowId): number {
  return ctx.page.rows.findIndex((r) => r.id === row);
}

export const plainText = (text: string) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').trim();
function firstWords(text: string): string {
  return text.replace(/[`*]/g, '').split(/[.:(]/)[0].trim().slice(0, 40);
}

export function ageOf(now: number, iso: string): string {
  const h = Math.floor((now - ms(iso)) / 3600000);
  return h < 1 ? `${Math.max(0, Math.floor((now - ms(iso)) / 60000))}m` : `${h}h`;
}
