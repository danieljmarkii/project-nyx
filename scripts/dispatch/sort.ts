// The sort (retro 4's D1, ruled A 2026-10-11; CUL-1872): every finding a session files goes
// through one of four doors, and only what can hurt an owner or blocks the goal asks for
// the PM's attention now. `.claude/commands/dispatch.md` § The sort and step 1's "Issues
// with no row", as a function.
//
// WHY A SCRIPT. The rule existed as prose on 10/9 ("Wave 7 by default") and fired
// approximately never (retro 2's L2). Here the order is structural: the harm read runs on
// every finding BEFORE anything can cover, skip or park it, so a QUIET finding cannot be
// hidden by being named on the page, carrying `Waiting on PM` or having a `Skipped` comment.
//
// THE BURDEN OF PROOF IS ON DARK. Code is live until the production read proves it dark:
// a key is dark only when its production value is `false`, or `{"enabled": false}` with an
// allowlist that is present and empty. A failed read, a key missing from production, no key
// named at all, an applied (or on-main) migration, or any live surface the dispatcher names
// is live. Proof is the only thing that moves a finding quieter; judgment may only move one
// toward harm, with one exception the rule text allows (an untagged finding whose own text
// plainly is LOUD-only, polish or a process idea), which must come in QUOTED and prints.
//
// Pure: the reads (Linear, `select key, value from app_config` through the production-read
// hook, `list_migrations`) come in as data; nothing here reads the network or the clock.
//
// STATED BLIND SPOTS (C-38):
//   - The script trusts the filer's tag. A finding tagged LOUD that can in fact quiet a
//     warning parks; the source PR's adversarial pass is what checks the tag.
//   - Which keys, migrations and live surfaces a finding sits behind is the dispatcher's
//     reading of its code. A key it never names is invisible, so NO key named reads live.
//   - Which arm of a flag the code is in is the dispatcher's reading too. Only code read as
//     the ON arm can be dark: the off arm is what every account not on an allowlist runs,
//     so an unstated arm reads live.
//   - Which keys are read through the allowlist resolver comes from the code (cli.ts derives
//     it from `lib/appConfig.ts` ALLOWLIST_FLAG_KEYS and `_shared/engineFlags.ts`
//     ENGINE_KEYS). A key read through `resolveFlagValue` somewhere else as well would be on
//     under the object shape there; the object shape is honoured only for those lists.
//   - Once any Direction tag is present, "quiet" anywhere in the text makes it QUIET: a LOUD
//     finding that mentions a quiet arm reads QUIET and goes to door 1 (loud, by design).
//   - Only `Gate: clinical` and `Gate: privacy` are harm labels (the two door 2 writes); the
//     older `Gate: design` / `device` / `deploy` labels gate other things and are not read.
//   - A finding filed with a LOUD tag over a quieting effect parks unless it names a `harm`
//     kind or carries a harm label; a second `Direction:` line naming QUIET wins.
//   - An issue with no `Direction:` line, no `relatedTo`, no gate label and no findings
//     milestone, filed outside the project, is not in the population (the groomer's
//     *Misrouted* report is its only reader).
//   - "Covered" is a word-bounded match of the id in the page outside the Board.
//   - The likelihood gate trusts the filer's `Trigger:` line as it trusts the tag. A rare
//     line over a bug one owner hits weekly parks it; the source PR's adversarial pass is
//     what checks the line. No line, or a cause outside the ruling's four, passes. So
//     does a regression or a normal week in the forms `rareTrigger` lists (an `Origin`
//     that is not `main`, "introduced", "one phone", "weekly", a reviewer's tag line that
//     contradicts the cause; CUL-3001); a two-phone race that says "one phone" errs loud.
//     What rests on the filer: a regression or a normal week in no listed form (the list is
//     open-ended, CUL-3001's residual), a class written with no "instance" or
//     "class" in it, and a correction made only in a comment, which the sort never reads.
//     A lone instance that writes "instance 2 of" passes as a class.

//   - Whether a find in *Before we ship* reaches an owner today is read only from what the
//     dispatcher names (a live surface, the flag's off arm, a key on for somebody else). With
//     nothing named it waits for the core, by name (wave.ts), and is never harm.
//   - `ownAccounts` is the dispatcher's read of which accounts are the PM's.

import { normRow, type Page, type RowId } from './page.ts';

export const V12_START = '2026-10-03T00:00:00Z'; // the project window; it never moves
export const SORT_START = '2026-10-11T00:00:00Z'; // team-wide Direction / relatedTo reads
export const LIVE_HARM = 'Live harm';
export const WAITING_ON_PM = 'Waiting on PM';
export const FINDINGS_MILESTONE = /found along the way/i;
// The finds a project does before it ships (PM, 2026-12-23, CUL-3355). A grooming run puts one
// here after reading it, so it needs no `blocks` relation to be in the wave (CUL-3386).
export const BEFORE_SHIP_MILESTONE = /^\s*before we ship\s*$/i;
export const HARM_GATES = ['Gate: clinical', 'Gate: privacy'];
const DAY = 24 * 3600 * 1000;

export type Direction = 'QUIET' | 'LOUD' | 'neither';
export type HarmKind = 'quiet' | 'corruption' | 'exposure' | 'loss';
export type ParkKind = 'err loud' | 'polish' | 'other' | 'rare';

export type Candidate = {
  id: string;
  title: string;
  description: string;
  inProject: boolean; // in the project being dispatched
  project?: string | null; // its project's name, for the --row offer
  createdAt: string;
  open: boolean;
  labels: string[];
  priority?: number; // Linear's own: 1 urgent to 4 low, 0 none
  parentId?: string | null;
  milestone?: string | null;
  blocks?: string[]; // open `blocks` relations, by issue id
  relatedTo?: string[];
  skipped?: boolean; // a `**Skipped for the run order**` comment
  skippedAt?: string; // when the newest one was posted: the PM's yes to ship with harm set aside is one from after the core's try
  // The live-or-dark reading of its code (the dispatcher's, from the code it names).
  keys?: string[]; // app_config keys the code sits behind
  migrations?: string[]; // migrations, triggers or policies it names or its code depends on
  liveSurfaces?: string[]; // a deployed function, data a live reader reads, unflagged code
  arm?: 'on' | 'off' | 'both'; // which arm of its flag the code is in; only 'on' can be dark
  // What it can do. Any value makes it harm whatever its tag: a `neither` or LOUD finding
  // that can expose, lose or corrupt data is door 1 or 2 (§ The sort, door 1's first cell).
  harm?: HarmKind;
  reading?: { kind: 'loud' | 'polish' | 'other'; quote: string }; // untagged only, quoted
  // § 11.2's question, put to a harm find by the day's readers: does it happen in ordinary use? Only
  // a no is written, in the find's own words. It sets the find aside, label kept (wave.ts).
  unusual?: { quote: string };
  kind?: 'polish' | 'other'; // a `neither` finding's parked kind
  // The class stop (findingsCap.ts, CUL-2992): the write path, surface or screen it is one
  // instance of, read by the dispatcher like `keys`; and whether a class-stop design brief
  // is already posted on it.
  surface?: string;
  classBrief?: boolean;
};

export type Door = 1 | 2 | 3 | 4;
// How far the core has come (wave.ts, CUL-3386): what a Before we ship find waits for.
export type CoreRead = { open: boolean; last?: RowId; ship: RowId[] };

export type Sorted = {
  id: string;
  finding: boolean; // false: asked-for work
  direction: Direction | 'untagged';
  harm: boolean;
  door: Door | 'covered' | 'asked' | 'wave'; // 'wave': after the core (wave.ts names each one)
  why: string[]; // the read, in words
  park?: ParkKind;
  blocksRow?: RowId; // door 3: the on-path row it blocks
  goLives?: string[];
  unlink?: string[]; // a parked finding's parent and `blocks` targets
};

export type Write = { issue: string; write: string; why: string };

export type NoRowProposal = { id: string; title: string; pr: string; after: string; blocks: RowId; migration: boolean; outside: boolean };
export type LiveFix = { id: string; title: string; project: string; claimed: boolean; since: string; stopgap: string };

export type SortInput = {
  now: string;
  page: Page;
  candidates: Candidate[];
  appConfig?: Record<string, unknown> | null; // production; absent or null: the read failed
  appliedMigrations?: string[];
  mainMigrations: string[];
  unmergedMigrations?: string[]; // migration files only in open PRs
  allowlistKeys?: string[]; // keys the code reads through the allowlist resolver
  ownAccounts?: string[]; // the PM's own account ids, read from production
  core?: CoreRead;
  goLives?: Record<string, string>; // key → its go-live issue
  issueStates?: Record<string, string>; // Linear state names, for go-lives
  rowIssues: Map<string, RowId>; // issue id → unmerged row, this project
  rowState: (row: RowId) => 'merged' | 'unmerged';
  claimed: Set<string>; // issues with a live claim
  lastRun?: string; // the digest counts what was filed since
  index?: string; // the ruling index, never offered
};

export type SortResult = {
  sorted: Sorted[];
  writes: Write[];
  noRow: NoRowProposal[];
  liveFixes: LiveFix[];
  unlink: { id: string; targets: string[] }[];
  digest: string;
};

const ms = (iso: string) => new Date(iso).getTime(); // parsed, never lexical (C-40)
// Labels compare case- and space-insensitively: `gate: clinical`, `Gate:clinical` and
// `live harm` are the same label to a reader, so they are to the sort.
const labelKey = (l: string) => l.toLowerCase().replace(/\s+/g, '');
export const hasLabel = (labels: string[], want: string) => labels.some((l) => labelKey(l) === labelKey(want));
const hasGate = (labels: string[]) => HARM_GATES.some((g) => hasLabel(labels, g));

// Step 1's population: the project's issues since 10-03, every open team-wide issue
// labelled `Live harm` or `Gate:` (no date window), and every open issue since 10-11
// carrying a `Direction:` line or a `relatedTo`.
export function inPopulation(c: Candidate): boolean {
  if (!c.open) return false;
  if (c.inProject && ms(c.createdAt) >= ms(V12_START)) return true;
  if (hasLabel(c.labels, LIVE_HARM) || hasGate(c.labels)) return true;
  return ms(c.createdAt) >= ms(SORT_START) && (hasDirectionLine(c.description) || !!c.relatedTo?.length);
}

// `Direction: QUIET`, in any shape a filer writes it: bold, a list item, a heading, a table
// cell (`| Direction | QUIET |`) or a table column headed `Direction` (the `|` after it is
// a separator, and a column's first value is the `---` rule, which no tag reads), mid-line after a
// TL;DR, and with any separator or none (`Direction — QUIET`, `Direction = LOUD`,
// `**Direction** neither`). `Directions` and `Direction of travel` are prose, never a tag.
const DIRECTION = /\bDirection\b[*_`\s]*[:|][*_`|\s]*([^\n|]*)/gi;
const DIRECTION_LOOSE = /\bDirection\b[*_`\s]*(?:[—–=-]+[*_`\s]*)?(QUIET|LOUD|neither)\b/gi;
export const hasDirectionLine = (d: string) =>
  new RegExp(DIRECTION.source, 'i').test(d) || new RegExp(DIRECTION_LOOSE.source, 'i').test(d);

// A class goes by its worst instance, and the burden is on LOUD: once any Direction tag is
// present, the word "quiet" (or "quieter", "quiets") ANYWHERE in the issue makes it QUIET,
// whatever order the lines come in; a tag value that names neither LOUD nor neither is no
// tag, which counts as QUIET. Only a description whose every tag value is LOUD or neither,
// and which never says quiet, is LOUD or neither.
export function directionOf(description: string): Direction | undefined {
  if (!hasDirectionLine(description)) return undefined;
  if (/\bquiet/i.test(description)) return 'QUIET';
  const values = [...description.matchAll(DIRECTION)].map((m) => m[1]).concat([...description.matchAll(DIRECTION_LOOSE)].map((m) => m[1]));
  let loud = false;
  for (const v of values) {
    const l = /\bloud\b/i.test(v);
    if (!l && !/\bneither\b/i.test(v)) return undefined;
    loud ||= l;
  }
  return loud ? 'LOUD' : 'neither';
}

// The ship bar's likelihood gate (PM ruling 2026-10-22, CUL-2123; AND since A13, 2026-12-06,
// CUL-2996). Before a project ships a harm finding is fixed now only if (a) it is a
// regression or one owner on one phone hits it in a normal week, AND (b) it loses or leaks
// data or drops a warning. Every harm finding meets (b), so (a) decides: a rare race that
// can lose data parks like any other, keeping its gate label and go-live `blocks` (the
// 10-22 OR let every two-phone race through: 31 of 51 pilot findings went Live harm).
// It parks only on a CLEAN line of its own, `Trigger: rare (<cause>)` with exactly one of
// the ruling's four causes in the brackets (list, bold or heading marks before it are fine;
// a `>` quote or a fenced line is a copy, never its own). Every other shape errs loud and
// passes: no clean line; any other line with "trigger" anywhere in it (`Triggered`,
// `meal_rollup_trigger`, a second instance in any shape, a quoted rule), since the sort
// cannot tell a passing instance from prose; any form of "regress"; a negation or an
// unlisted cause.
// `text` is the title and description together. Returns the clean value, or undefined.
const CLEAN_RARE = /^[\s*_#-]*Trigger[*_`]*\s*:[*_`]*\s*(rare\s*\(\s*(?:two phones|timing|storage failure|clock skew)\s*\))[*_`]*\s*\.?\s*$/i;
// A class (it names instances, or calls itself one) always passes: one instance a normal
// owner hits makes the class fixed now, and an instance need not say "trigger" (pass 2).
const CLASS = /\b(instances?|class)\b/i;
// An `Origin` that is not exactly `main` says this project introduced it: a regression
// (A13 (a)). `diff` from a reviewer; `PR-38`, `[PR-38](url)`, `main → PR-38` or `this
// project` from a later row of the same project, whose reviewer reads an earlier merged row
// as main (CUL-3001). The value runs to the next `·`, `|`, `;`, `,` or sentence end, every
// mark and escape dropped; a trailing `(…)` is a note, so `Origin: main (found by PR-40)`
// still parks. A field read only after a separator, so prose "origin" is no field.
const SEP = String.raw`\s*[*_\`]*\s*(?:->|=>|[:=|—–(→·-]|\bis\b)`;
const fieldValues = (field: string, text: string) =>
  [...text.matchAll(new RegExp(`\\b${field}\\b${SEP}(.*)$`, 'gim'))].map((m) =>
    m[1].split(/[·|;,]|\.(?:\s|$)/)[0].replace(/\([^)]*\)\s*\.?\s*$/, '').replace(/[^a-z0-9\s]/gi, ' ').trim().toLowerCase(),
  );
const ORIGIN = 'Origin';
const originNotMain = (text: string) => fieldValues(ORIGIN, text).some((v) => v !== 'main');
// A regression or a normal week in other words (CUL-3001). A PR named alone is neither:
// nearly every finding cites the PR whose review found it. Both lists err loud: a two-phone
// race that says "one phone" passes.
const REGRESSION_WORDS = /introduc(?:e|ed|es|ing)\b|\bbr(?:oke|oken|eaks)\b|\bcaused by\b|\bsince (?:PR|#)|\b(?:landed|added|came)(?: in| with| in with) (?:PR|#)|\bthis project\b/i;
const NORMAL_WEEK = /\b(?:one|single|1)[- ](?:owner|phone|device|iphone)\b|\bnormal (?:week|day)\b|\b(?:every|any|each|all) (?:owners?|users?|day|week|night|time|launch|meal)\b|\b(?:daily|weekly)\b/i;
// A reviewer's tag line that contradicts the rare cause states a normal week: `Devices: 1`
// against two phones, `Timing: any` against timing or clock skew, `Precondition: none`
// against a storage failure (CUL-3001). Read in every separator shape Origin is.
const first = (field: string, text: string) => fieldValues(field, text).map((v) => v.split(/\s+/)[0]);
function tagContradicts(cause: string, text: string): boolean {
  if (/two phones/i.test(cause)) return first('Devices?', text).some((v) => v === '1' || v === 'one');
  if (/timing|clock skew/i.test(cause)) return first('Timing', text).some((v) => v.startsWith('any'));
  return first('Pre-?conditions?', text).includes('none');
}
// The text is read raw, Linear's tags included: a link's slug (a "regression" or "class"
// title) passes, and a tag on the rare line keeps it dirty (CUL-3001 pass 2).
export const saysCaused = (text: string) => /regress/i.test(text) || originNotMain(text) || REGRESSION_WORDS.test(text);
export function rareTrigger(text: string): string | undefined {
  if (/regress/i.test(text) || originNotMain(text) || REGRESSION_WORDS.test(text) || NORMAL_WEEK.test(text) || CLASS.test(text)) return undefined;
  let fenced = false;
  let found: string | undefined;
  for (const l of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) fenced = !fenced;
    const clean = fenced ? undefined : CLEAN_RARE.exec(l)?.[1];
    if (clean) found ??= clean;
    else if (/trigger/i.test(l)) return undefined;
  }
  return found && tagContradicts(found, text) ? undefined : found;
}

// A parked finding holds nothing: its parent and `blocks` targets are offered for unlink.
const unlinkOf = (c: Candidate) => [...(c.parentId ? [c.parentId] : []), ...(c.blocks ?? [])];

const hasHarmLabel = (c: Candidate) => hasLabel(c.labels, LIVE_HARM) || hasGate(c.labels);
// The harm read, alone: what nothing covers, skips or parks but the likelihood gate.
export function isHarm(c: Candidate): boolean {
  const tag = directionOf(c.description);
  return isFinding(c) && (hasHarmLabel(c) || tag === 'QUIET' || (!tag && !c.reading?.quote.trim()) || c.harm !== undefined);
}

export function isFinding(c: Candidate): boolean {
  return (
    hasDirectionLine(c.description) ||
    hasLabel(c.labels, LIVE_HARM) ||
    hasGate(c.labels) ||
    !!c.relatedTo?.length ||
    c.harm !== undefined ||
    // Moving a find into Before we ship never makes it less of one: untagged there, it is QUIET too.
    (!!c.milestone && (FINDINGS_MILESTONE.test(c.milestone) || BEFORE_SHIP_MILESTONE.test(c.milestone)))
  );
}

// A key is dark only when its production value is `false`, or `{"enabled": false}` with an
// allowlist that is present and empty AND the code reads the key through the allowlist
// resolver. `{"enabled": true, "allowlist": []}` is on for everyone; an allowlist naming
// any account, the PM's included, is live. A kill switch read by `resolveFlagValue` (every
// non-boolean resolves to its fallback, `true` for the AI-read gates) is on for everyone
// under the object shape, so the object counts only for an allowlist-read key.
export function keyDark(value: unknown, allowlistRead = false): boolean {
  if (value === false) return true;
  if (!allowlistRead || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return o.enabled === false && Array.isArray(o.allowlist) && o.allowlist.length === 0;
}

// On for the PM's own accounts and nobody else (R8, ruled 2026-12-24): switched off for everyone,
// an allowlist the code honours, and every name on it theirs. Anything else reaches somebody.
export function ownOnly(value: unknown, allowlistRead: boolean, own?: string[]): boolean {
  if (!allowlistRead || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  const mine = new Set((Array.isArray(own) ? own : []).filter((x) => typeof x === 'string').map((x) => x.trim().toLowerCase()));
  return o.enabled === false && Array.isArray(o.allowlist) && o.allowlist.length > 0 && o.allowlist.every((x) => typeof x === 'string' && mine.has(x.trim().toLowerCase()));
}

const migrationKey = (m: string) =>
  m.replace(/^.*\//, '').replace(/\.sql$/, '').replace(/^\d+[a-z]?_/, '').replace(/-/g, '_').toLowerCase();

export type LiveFacts = Pick<Candidate, 'keys' | 'migrations' | 'liveSurfaces' | 'arm'>;
export type DarkContext = {
  appConfig?: Record<string, unknown> | null;
  appliedMigrations?: string[];
  mainMigrations: string[];
  unmergedMigrations?: string[];
  allowlistKeys?: string[];
  ownAccounts?: string[];
};

// Why the code is live, or [] when the production read proves it dark. Every branch that
// cannot prove dark says live: the burden of proof is on dark.
export function liveReasons(c: LiveFacts, ctx: DarkContext): string[] {
  const why: string[] = [];
  for (const s of c.liveSurfaces ?? []) why.push(`live surface: ${s}`);
  if (c.arm === 'off' || c.arm === 'both') why.push("the code is in the flag's off arm, which every account not on an allowlist runs");
  else if (c.arm !== 'on') why.push('which arm of the flag the code is in is not stated (the off arm runs for every account)');
  const keys = c.keys ?? [];
  if (!keys.length) why.push('no app_config key identified');
  const allowlist = new Set(ctx.allowlistKeys ?? []);
  if (!ctx.appConfig) why.push('the production app_config read failed or was not taken');
  else
    for (const k of keys) {
      if (!Object.prototype.hasOwnProperty.call(ctx.appConfig, k)) why.push(`${k} is missing from production app_config`);
      else if (!keyDark(ctx.appConfig[k], allowlist.has(k)) && !ownOnly(ctx.appConfig[k], allowlist.has(k), ctx.ownAccounts))
        why.push(`${k} is ${JSON.stringify(ctx.appConfig[k])} in production${allowlist.has(k) ? '' : ' (not read through the allowlist resolver, so only false is dark)'}`);
    }
  // A named migration is dark only when it matches a migration file that is still only in
  // an open PR and is not applied. A trigger, a policy, or a name that matches no file reads
  // live: an applied trigger or policy is always live, and an unmatched name cannot be shown
  // unapplied.
  const onMain = new Set(ctx.mainMigrations.map(migrationKey));
  const unmerged = new Set((ctx.unmergedMigrations ?? []).map(migrationKey));
  const applied = ctx.appliedMigrations ? new Set(ctx.appliedMigrations.map(migrationKey)) : undefined;
  for (const m of c.migrations ?? []) {
    const k = migrationKey(m);
    if (!applied) why.push(`migration ${m}: the applied list was not read`);
    else if (applied.has(k)) why.push(`migration ${m} is applied`);
    else if (onMain.has(k)) why.push(`migration ${m} is on main`);
    else if (!unmerged.has(k)) why.push(`${m} matches no unmerged migration file, so it cannot be shown unapplied`);
  }
  return why;
}

// What says a find that is no harm reaches an owner today, so it goes ahead of the core. Only what
// was read counts: unlike harm, one nobody has read waits, and is named as waiting.
export function reachesOwners(c: Candidate, ctx: DarkContext): string[] {
  const why = (c.liveSurfaces ?? []).map((s) => `live surface: ${s}`);
  if (c.arm === 'off' || c.arm === 'both') why.push("it is in the flag's off arm, which owners run");
  for (const k of c.keys ?? []) {
    const v = ctx.appConfig?.[k];
    const listed = !!ctx.allowlistKeys?.includes(k);
    if (v !== undefined && !keyDark(v, listed) && !ownOnly(v, listed, ctx.ownAccounts)) why.push(`${k} is on for somebody else`);
  }
  // What worked before and broke. `Origin: diff` alone is not that: every find on new code carries it.
  if (c.labels.some((l) => /regress/i.test(l)) || /(?<!\b(?:not|no|never)(?: a)? )\b(?:regression(?! (?:tests?|suites?|guards?))|regressed)\b/i.test(`${c.title}\n${c.description}`)) why.push('it says it is a regression');
  return why;
}

export function sortFindings(input: SortInput): SortResult {
  const now = ms(input.now);
  const pop = input.candidates.filter(inPopulation);
  const onPath = new Set((input.page.doneMeans ?? []).map(normRow));
  const pathRowOf = (issue: string): RowId | undefined => {
    const row = input.rowIssues.get(issue);
    if (!row || input.rowState(row) === 'merged') return undefined;
    return row.split(' + ').map(normRow).some((p) => onPath.has(p)) ? row : undefined;
  };
  // A Before we ship find waits for the core and becomes the wave (CUL-3386), unless it reaches an
  // owner today. So does one that holds only a ship row, since that row waits for the wave.
  const isShip = (c: Candidate) => BEFORE_SHIP_MILESTONE.test(c.milestone ?? '') && c.inProject;
  const early = (c: Candidate) => (input.core?.open && input.core.last ? reachesOwners(c, input) : []);
  const holds = (c: Candidate) => (c.blocks ?? []).map(pathRowOf).filter((x): x is RowId => !!x);
  const coreRow = (c: Candidate) => holds(c).find((x) => !input.core?.ship.includes(x));
  // (c) Covered and skipped suppress only a door-3 offer, never the harm read above it.
  const offerSuppressed = (c: Candidate) =>
    new RegExp(`\\b${c.id}\\b`).test(input.page.plain) || !!c.skipped || hasLabel(c.labels, WAITING_ON_PM) || c.id === input.index;

  const sorted: Sorted[] = [];
  const writes: Write[] = [];
  for (const c of pop) {
    const finding = isFinding(c);
    const tag = directionOf(c.description);
    const direction: Sorted['direction'] = tag ?? 'untagged';
    const s: Sorted = { id: c.id, finding, direction, harm: false, door: 'asked', why: [] };
    sorted.push(s);

    if (finding) {
      // (a) The harm read, first, on every finding: nothing below can cover, skip or park it.
      const labelled = hasHarmLabel(c);
      // A reading applies only to an untagged finding: an explicit QUIET is harm above it.
      const readAway = !!c.reading && c.reading.quote.trim().length > 0;
      s.harm = isHarm(c);
      if (labelled) s.why.push(`labelled ${c.labels.filter((l) => labelKey(l) === labelKey(LIVE_HARM) || HARM_GATES.some((g) => labelKey(g) === labelKey(l))).join(', ')}`);
      if (tag === 'QUIET') s.why.push('tagged QUIET');
      if (c.harm !== undefined) s.why.push(`it can ${c.harm === 'quiet' ? 'quiet a warning' : c.harm === 'corruption' ? 'corrupt what a live reader shows' : c.harm === 'exposure' ? 'expose data' : 'lose data'}`);
      if (!tag && !readAway) s.why.push('untagged, so QUIET');
      if (!tag && readAway) s.why.push(`untagged, read as ${c.reading!.kind}: "${c.reading!.quote.trim()}"`);

      if (s.harm) {
        // The likelihood gate, ahead of the Live harm door: a rare trigger parks, a leak or a
        // loss included (A13's AND). It decides fix now or park, never who rules: a clinical
        // finding that passes still needs its ruling below.
        // Scoped as ruled: this project's own findings, on a page that states its Ship bar.
        // Another project's finding is that project's dispatcher's to gate.
        const goLives = [...new Set((c.keys ?? []).map((k) => input.goLives?.[k]))];
        const missingGoLive = (c.keys ?? []).filter((k) => !input.goLives?.[k]).map((k) => `${k} has no go-live issue`);
        const closed = goLives
          .filter((g): g is string => !!g)
          .filter((g) => {
            const st = input.issueStates?.[g];
            return !st || /^(Done|Canceled|Cancelled|Duplicate)$/i.test(st);
          })
          .map((g) => `go-live ${g} is ${input.issueStates?.[g] ?? 'unread'}`);
        const unblocked = goLives.filter((g): g is string => !!g && !(c.blocks ?? []).includes(g)).map((g) => `no blocks relation to go-live ${g}`);
        // A rare park holds every go-live its keys sit behind (A13): each one named, open and
        // blocked. One it cannot hold, it does not park; the finding falls through, loud.
        const unheld = [...missingGoLive, ...closed, ...unblocked];
        const regressLabel = c.labels.some((l) => /regress/i.test(l));
        const rare = c.inProject && input.page.shipBar && !regressLabel ? rareTrigger(`${c.title}\n${c.description}`) : undefined;
        if (rare && unheld.length) s.why.push(`a rare Trigger "${rare}", but a park cannot hold its go-live`);
        if (rare && !unheld.length) {
          s.door = 4;
          s.park = 'rare';
          s.why.push(`fails the likelihood gate: Trigger "${rare}"; parked, Direction kept`);
          const wasLive = hasLabel(c.labels, LIVE_HARM);
          if (wasLive) writes.push({ issue: c.id, write: `remove label ${LIVE_HARM}`, why: s.why.join('; ') });
          // A go-live it gates keeps its blocks and gains door 2's Gate: label if it has none,
          // so no prune frees it: parking never ships a known QUIET, leaking or losing finding dark.
          const goLiveIds = new Set(Object.values(input.goLives ?? {}));
          const holdsGoLive = (c.keys ?? []).length > 0 || (c.blocks ?? []).some((b) => goLiveIds.has(b));
          if (holdsGoLive && !hasGate(c.labels)) {
            const gate = c.harm === 'exposure' || c.harm === 'loss' ? 'Gate: privacy' : 'Gate: clinical';
            writes.push({ issue: c.id, write: `add label ${gate}`, why: 'a parked rare finding holds its go-live with its Gate: label so no prune can close it' });
          }
          const rareUnlink = unlinkOf(c).filter((t) => !goLiveIds.has(t));
          if (rareUnlink.length) s.unlink = rareUnlink;
          continue;
        }
        const live = liveReasons(c, c.inProject ? input : { ...input, ownAccounts: undefined });
        if (live.length) {
          s.door = 1;
          s.why.push(...live);
        } else if (unheld.length) {
          s.door = 1;
          s.why.push('proven dark', ...unheld);
        } else {
          s.door = 2;
          s.goLives = goLives as string[];
          s.why.push(`proven dark: ${(c.keys ?? []).map((k) => `${k} ${JSON.stringify(input.appConfig![k])}`).join(', ')}`);
        }

        if (s.door === 1) {
          if (!hasLabel(c.labels, LIVE_HARM)) writes.push({ issue: c.id, write: `add label ${LIVE_HARM}`, why: s.why.join('; ') });
          const unclaimed = !input.claimed.has(c.id) && now - ms(c.createdAt) >= DAY;
          if (unclaimed && !hasLabel(c.labels, WAITING_ON_PM)) writes.push({ issue: c.id, write: `add label ${WAITING_ON_PM}`, why: `${LIVE_HARM} with no live claim 24 hours after it was filed` });
        } else {
          if (hasLabel(c.labels, LIVE_HARM)) writes.push({ issue: c.id, write: `remove label ${LIVE_HARM}`, why: s.why.join('; ') });
          if (!hasGate(c.labels)) {
            const g = c.harm === 'exposure' || c.harm === 'loss' ? 'Gate: privacy' : 'Gate: clinical';
            writes.push({ issue: c.id, write: `add label ${g}`, why: 'a door-2 gate carries its Gate: label so no prune can close it' });
          }
        }
        continue;
      }

      // (b) Not harm. Only a `neither` finding can block the goal; LOUD-only always parks.
      const row = tag === 'neither' ? coreRow(c) : undefined;
      const waits = isShip(c) || (tag === 'neither' && c.inProject && holds(c).length > 0); // placed by a grooming run, so its tag no longer decides
      const reaches = !row && waits ? early(c) : [];
      if (row || reaches.length) {
        s.blocksRow = row ?? input.core!.last;
        s.door = offerSuppressed(c) ? 'covered' : 3;
        s.why.push(row ? `tagged neither; blocks on-path PR-${row}` : `Before we ship, and it goes ahead of the core: ${reaches.join('; ')}`);
        continue;
      }
      if (waits) {
        s.door = 'wave';
        s.why.push('Before we ship: it waits for the core, then goes in the wave');
        continue;
      }
      if (tag === 'neither' && holds(c).length) {
        s.blocksRow = holds(c)[0]; // another project's, which is no part of this wave
        s.door = offerSuppressed(c) ? 'covered' : 3;
        s.why.push(`tagged neither; blocks on-path PR-${s.blocksRow}`);
        continue;
      }
      s.door = 4;
      const k: ParkKind = tag === 'LOUD' || c.reading?.kind === 'loud' ? 'err loud' : tag === 'neither' ? c.kind ?? 'other' : c.reading?.kind ?? 'other';
      s.park = k;
      if (unlinkOf(c).length) s.unlink = unlinkOf(c);
      s.why.push(`parked (${s.park})`);
      continue;
    }

    // (c) Asked-for work: offered only when it blocks an on-path row and nothing covers it.
    // One in Before we ship is a finding by where it is (isFinding), so none comes here.
    const row = coreRow(c) ?? holds(c)[0];
    if (c.inProject && row) {
      s.blocksRow = row;
      s.door = offerSuppressed(c) ? 'covered' : 3;
      s.why.push(`asked-for work; blocks on-path PR-${row}`);
    }
  }

  // Door-3 offers, in ascending id, each with its proposed PR number (step 1).
  const offers = sorted
    .filter((s) => s.door === 3)
    .map((s) => input.candidates.find((c) => c.id === s.id)!)
    .sort((a, b) => Number(a.id.replace(/\D/g, '')) - Number(b.id.replace(/\D/g, '')));
  const taken = new Set(input.page.rows.map((r) => r.id).filter(Boolean).flatMap((id) => id.split(' + ').map(normRow)));
  const noRow: NoRowProposal[] = [];
  for (const c of offers) {
    const s = sorted.find((x) => x.id === c.id)!;
    const source = sourceRow(c, input.page);
    let pr = '?';
    const own = /\bPR-(\d{2}[a-z]?)\b/.exec(c.title)?.[1];
    if (own && !taken.has(normRow(own))) pr = normRow(own);
    else if (source) {
      const base = normRow(source.split(' + ')[0]).replace(/[a-z]$/, '');
      for (const l of 'abcdefghijklmnopqrstuvwxyz')
        if (!taken.has(`${base}${l}`)) {
          pr = `${base}${l}`;
          break;
        }
    }
    if (pr !== '?') taken.add(pr);
    noRow.push({
      id: c.id,
      title: c.title.split('\n')[0].slice(0, 100),
      pr,
      after: source ? `PR-${source}` : '',
      blocks: s.blocksRow!,
      migration: /\bmigration\b|\bschema\b/i.test(`${c.title} ${c.description}`),
      outside: !c.inProject,
    });
  }

  const liveFixes: LiveFix[] = sorted
    .filter((s) => s.door === 1)
    .map((s) => {
      const c = input.candidates.find((x) => x.id === s.id)!;
      return {
        id: c.id,
        title: c.title.split('\n')[0].slice(0, 80),
        project: c.project ?? (c.inProject ? 'this project' : 'no project'),
        claimed: input.claimed.has(c.id),
        since: c.createdAt,
        stopgap: stopgapOf(c.harm),
      };
    });

  const unlink = sorted.filter((s) => s.unlink).map((s) => ({ id: s.id, targets: s.unlink! }));
  return { sorted, writes, noRow, liveFixes, unlink, digest: digestLine(sorted, input) };
}

// A stopgap fails toward the louder output, or switches the leaking path off; it never
// removes a warning surface with nothing as loud in its place (§ The sort).
export function stopgapOf(harm?: HarmKind): string {
  return harm === 'exposure' || harm === 'loss'
    ? 'if the fix needs a ruling, ship the stopgap first: switch the leaking path off'
    : 'if the fix needs a ruling, ship the stopgap first: force the louder output on where the quieter one shows; never remove a warning with nothing as loud in its place';
}

// The source row of a door-3 offer: the row whose issue is its parent, else the one row
// whose issue or PR number its description names. Two at the same rung, or none: none.
function sourceRow(c: Candidate, page: Page): RowId | undefined {
  const rows = page.rows.filter((r) => r.id);
  if (c.parentId) {
    const hit = rows.filter((r) => r.issues.includes(c.parentId!));
    if (hit.length === 1) return hit[0].id;
    if (hit.length > 1) return undefined;
  }
  const named = rows.filter((r) => r.issues.some((i) => new RegExp(`\\b${i}\\b`).test(c.description)) || r.id.split(' + ').some((p) => new RegExp(`\\bPR-${p}\\b`, 'i').test(c.description)));
  return named.length === 1 ? named[0].id : undefined;
}

function digestLine(sorted: Sorted[], input: SortInput): string {
  const since = input.lastRun ? ms(input.lastRun) : -Infinity;
  const created = new Map(input.candidates.map((c) => [c.id, ms(c.createdAt)]));
  const fresh = sorted.filter((s) => s.finding && (created.get(s.id) ?? 0) > since);
  const live = fresh.filter((s) => s.door === 1);
  const door3 = fresh.filter((s) => s.door === 3);
  const gates = fresh.filter((s) => s.door === 2);
  const later = fresh.filter((s) => s.door === 'wave');
  const parked = fresh.filter((s) => s.door === 4);
  const title = (id: string) => (input.candidates.find((c) => c.id === id)?.title ?? '').split('\n')[0].slice(0, 40);
  const parts = [`${fresh.length}`];
  if (live.length) parts.push(`${live.length} live fix (${live.map((s) => `${s.id}, ${title(s.id)}`).join('; ')})`);
  const byRow = new Map<RowId, number>();
  for (const s of door3) byRow.set(s.blocksRow!, (byRow.get(s.blocksRow!) ?? 0) + 1);
  for (const [row, n] of byRow) parts.push(`${n} blocks PR-${row} (proposed below)`);
  if (later.length) parts.push(`${later.length} for the wave`);
  const byGate = new Map<string, number>();
  for (const s of gates) for (const g of s.goLives ?? []) byGate.set(g, (byGate.get(g) ?? 0) + 1);
  for (const [g, n] of byGate) parts.push(`${n} gate on ${g}`);
  const k = (p: ParkKind) => parked.filter((s) => s.park === p).length;
  parts.push(`${parked.length} parked (${k('err loud')} err loud, ${k('polish')} polish, ${k('other')} other${k('rare') ? `, ${k('rare')} rare` : ''})`);
  return `Found since last run: ${parts.join(' · ')}`;
}
