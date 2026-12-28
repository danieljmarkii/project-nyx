// The one door for what the dispatcher read (CUL-3367). Pure.
//
// WHY. The planner takes a fact nobody gave as "nothing there", which is the answer that starts a
// row. Its reviewers found nine ways to write a fact so that it said nothing at all: a pull
// request `MERGED`, a session `running`, a row written `1`, a time of `T24:10Z`, a list left out.
// So every fact comes through here first. One that can be read one way is put in the planner's own
// form; any other is named in `unread`, and nothing starts until it is given (an issue half read
// holds its own row alone, plan.ts). What holds nothing is named in `said`, so no line below reads
// as if somebody had looked.

import type { MainRun } from './go.ts';
import type { ProjectRef } from './offer.ts';
import { normRow } from './page.ts';
import type { ClaimFact, IssueFact, Launch, PlanInput, PrFact, ProjectInput, SessionBucket } from './plan.ts';
import type { RunFacts } from './preflight.ts';
import { utc, type Created } from './record.ts';
import { LIVE_HARM, WAITING_ON_PM } from './sort.ts';
import type { CheckRun, Note, Wake } from './stall.ts';
import { isMemory, parseLaunchLines, unreadLaunches, type Post, type RawPost, type Trigger } from './status.ts';
import type { Heard } from './typed.ts';
import { rowIn } from './words.ts';

type PageInput = ProjectInput & { descriptionFile?: string };

// facts.json, as the dispatcher writes it (cli.ts's header says what each one is).
// What cli.ts reads for itself, from the code, main or the PM's words, is no fact.
export type Facts = Omit<PlanInput, 'project' | 'others' | 'go' | 'picks' | 'tried' | 'triedFirst' | 'out' | 'rollbacks' | 'allowlistKeys' | 'productionLib'> & {
  project: PageInput;
  others?: PageInput[];
  updates?: RawPost[];
  updatesSince?: string;
  branches?: string[];
  triggers?: Trigger[] | { data: unknown[]; has_more?: boolean };
  unblock?: string[];
  index?: string;
  dispatcher?: string;
  teach?: string;
  picked?: Record<string, string>;
  heard?: Heard;
  checkRuns?: Record<string, CheckRun[] | { check_runs: CheckRun[] }>;
  headShas?: Record<string, string>;
  notes?: Note[];
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  mainRuns?: MainRun[] | { workflow_runs: MainRun[] };
  run?: RunFacts;
};
export type Pick = { name: string; at: string };
export type Checked = Omit<Facts, 'updates' | 'mainRuns' | 'picked' | 'triggers' | 'checkRuns'> & { posts: Post[]; mainRuns?: MainRun[]; picked?: Pick[]; triggers?: Trigger[]; checkRuns?: Record<string, CheckRun[]> };

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
export const FACTS_KEEP_MIN = 30;
const AHEAD_MIN = 2; // two clocks may differ by this much

const BUCKETS: Record<string, SessionBucket> = { working: 'working', blocked: 'blocked', review_ready: 'review_ready', completed: 'completed', failed: 'failed', gone: 'gone', archived: 'gone' };
// Linear's state names, and the types behind them.
const STATES: Record<string, string> = {
  triage: 'Triage', backlog: 'Backlog', todo: 'Todo', unstarted: 'Todo', 'in progress': 'In Progress', started: 'In Progress', 'in review': 'In Review',
  done: 'Done', completed: 'Done', canceled: 'Canceled', cancelled: 'Canceled', duplicate: 'Duplicate',
};
// Whether a pull request can merge: GitHub's own answer, its longer one, and `gh`'s. Of the longer
// ones only `dirty` is a conflict. What a `blocked` one lacks is in its checks, read by themselves.
const MERGES: Record<string, boolean | null> = {
  true: true, mergeable: true, clean: true, unstable: true, blocked: true, behind: true, 'has hooks': true, draft: true,
  false: false, conflicting: false, dirty: false, null: null, unknown: null,
};
export const nameKey = (x: unknown) => String(x ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');
const clockTime = (x: unknown) => (typeof x === 'string' ? utc(x) : undefined);
const yes = (x: unknown) => nameKey(x) === 'true';
const issueOf = (x: unknown) => (typeof x === 'string' && /^cul-\d+$/i.test(x.trim()) ? x.trim().toUpperCase() : undefined);
const sessionOf = <T>(x: T) => (typeof x === 'string' ? x.trim().replace(/^cse_/, 'session_') : x);
const bySession = <T>(x: Record<string, T>) => Object.fromEntries(Object.entries(x).map(([s, v]) => [sessionOf(s), v]));
// GitHub's own names for what a dispatcher may copy as they stand.
type AsGitHub = { merged?: boolean; mergeable_state?: string; merged_at?: string | null; closed_at?: string | null; created_at?: string; updated_at?: string };
// A list, or the whole answer that holds it under `key`.
const listIn = (x: unknown, key: string): Record<string, unknown>[] | undefined => {
  const xs = isObject(x) ? x[key] : x;
  return Array.isArray(xs) && xs.every(isObject) ? xs : undefined;
};
const textIn = (...xs: unknown[]) => xs.find((x): x is string => typeof x === 'string');

// `1`, `PR-07`, `PR-07 + 08`: a row as the page writes it. `adhoc` stands for its issue.
export const rowOf = (s: unknown): string | undefined => {
  const parts = String(s ?? '').split('+').map((p) => rowIn(p.trim()));
  return parts.every(Boolean) ? parts.map((p) => normRow(p!)).join(' + ') : undefined;
};

export function checkFacts(given: Facts, clock: string): { facts: Checked; unread: string[]; said: string[] } {
  const unread: string[] = [];
  const said: string[] = [];
  const quoted = (x: unknown) => `"${String(x).slice(0, 60)}"`;
  // A time nobody can read, or one still to come, counts as now, the answer that holds most, and is named.
  const past = (x: unknown): string | undefined => (ms(clockTime(x)) - ms(clock) <= AHEAD_MIN * 60_000 ? clockTime(x) : undefined);
  const time = (x: unknown, of: string): string => past(x) ?? (unread.push(`${of} (${quoted(x)} is ${clockTime(x) ? `ahead of this machine's clock, ${clock}` : 'no time'})`), clock);
  const entries = <T>(x: unknown[], what: string, fits: (e: unknown) => boolean = isObject): T[] => {
    if (!x.every(fits)) unread.push(`${what}: one is given as ${quoted(x.find((e) => !fits(e)))}`);
    return x.filter(fits) as T[];
  };
  const list = <T>(key: 'prs' | 'claims' | 'launches' | 'mainMigrations' | 'updates', what: string, fits?: (e: unknown) => boolean): T[] => {
    const x = given[key] as unknown;
    if (Array.isArray(x)) return entries(x, what, fits);
    unread.push(`${what} (the \`${key}\` fact, an empty list if there are none)`);
    return [];
  };

  const now = clockTime(given.now);
  const off = (ms(clock) - ms(now)) / 60_000;
  const again = "make step 1's reads again, with `now` from `date -u`";
  if (!now) unread.push(`when the facts were read (\`now\` is ${quoted(given.now)}): ${again}`);
  else if (off > FACTS_KEEP_MIN) unread.push(`anything after ${now}, ${Math.round(off)} minutes ago by this machine's clock: ${again}`);
  else if (off < -AHEAD_MIN) unread.push(`the facts' time, ${now}, is ahead of this machine's (${clock}): ${again}`);

  const prs = list<PrFact & AsGitHub>('prs', 'every open pull request, and the closed ones, merged or not').flatMap((pr): PrFact[] => {
    const p = { ...pr, createdAt: pr.createdAt ?? pr.created_at, updatedAt: pr.updatedAt ?? pr.updated_at, mergedAt: pr.mergedAt ?? pr.merged_at ?? undefined, closedAt: pr.closedAt ?? pr.closed_at ?? undefined };
    const at = nameKey(p.state);
    const state = at === 'merged' || (at === 'closed' && (p.mergedAt || yes(p.merged))) ? 'merged' : at === 'open' || at === 'closed' ? at : undefined;
    if (!state || !Number.isInteger(p.number) || typeof p.title !== 'string' || typeof p.headRef !== 'string') {
      unread.push(`pull request #${p.number ?? '?'}: its number, title, head branch and state (${quoted(p.state)}; open, merged or closed)`);
      return [];
    }
    // A moved file is read under both its names: it may have left a folder that holds native code.
    const files = Array.isArray(p.files) ? (p.files as unknown[]).flatMap((f) => (isObject(f) ? [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])] : [f])) : undefined;
    const when = (k: 'updatedAt' | 'mergedAt' | 'closedAt' | 'lastCommitAt') => (p[k] ? { [k]: time(p[k], `#${p.number}'s ${k}`) } : {});
    const merges = p.mergeable === undefined ? p.mergeable_state : p.mergeable;
    const mergeable = merges === undefined ? undefined : MERGES[nameKey(`${merges}`)];
    if (merges !== undefined && mergeable === undefined) said.push(`mergeable of #${p.number}`);
    return [{ ...p, state, mergeable, draft: yes(p.draft), createdAt: time(p.createdAt, `when #${p.number} was opened`), updatedAt: undefined, mergedAt: undefined, closedAt: undefined, lastCommitAt: undefined, ...when('updatedAt'), ...when('mergedAt'), ...when('closedAt'), ...when('lastCommitAt'), files: strings(files) ? files : undefined }];
  });

  // An issue read in part is held by its own row (plan.ts), so what is wrong is taken away here.
  const issues: Record<string, IssueFact> = {};
  if (!isObject(given.issues)) unread.push("every row's issue (the `issues` fact)");
  for (const [id, f] of Object.entries(isObject(given.issues) ? given.issues : {})) {
    const state = STATES[nameKey(f?.state)];
    if (!state) continue;
    const blocked = f.blockedBy as unknown[] | undefined;
    const whole = Array.isArray(blocked) && blocked.every((b) => isObject(b) && typeof b.id === 'string' && typeof b.open === 'boolean');
    const labels = strings(f.labels) ? f.labels.map((l) => [WAITING_ON_PM, LIVE_HARM].find((k) => nameKey(k) === nameKey(l)) ?? l) : undefined;
    const parentId = issueOf(f.parentId);
    if (f.parentId && !parentId) unread.push(`which issue ${id} is part of (its \`parentId\` is ${quoted(f.parentId)}, no issue id)`);
    issues[id.toUpperCase()] = { ...f, id: id.toUpperCase(), state, labels, blockedBy: whole ? f.blockedBy : undefined, parentId };
  }

  const sessions: Record<string, SessionBucket> = {};
  for (const [id, b] of Object.entries(isObject(given.sessions) ? given.sessions : {})) {
    const bucket = BUCKETS[nameKey(b).replace(/ /g, '_')];
    if (bucket) sessions[sessionOf(id)] = bucket; // any other is not read, and plan.ts asks for it
  }

  const claims = list<ClaimFact>('claims', "the newest claim on every row's issue").flatMap((c): ClaimFact[] => {
    const issue = issueOf(c.issue);
    if (!issue) unread.push(`which issue is claimed on ${c.branch ?? 'a branch it does not name'} (${quoted(c.issue)} is no issue id)`);
    else if (typeof c.branch !== 'string' && !yes(c.released)) unread.push(`which branch ${issue} is claimed on (its \`branch\`; a claim that names none is no claim, so leave it out)`);
    return issue ? [{ ...c, issue, session: sessionOf(c.session), released: yes(c.released), at: time(c.at, `when ${issue} was claimed`) }] : [];
  });
  // A row that is no number (`adhoc`, or none given) stands for its issue. Any other is not guessed at.
  const launches = list<Launch>('launches', "every project's launch lines").map((l) => {
    const row = rowOf(l.row) ?? issueOf(l.row);
    const issue = issueOf(l.issue) ?? issueOf(l.row);
    const session = sessionOf(l.session);
    const who = session ?? l.branch ?? (issue ? `the launch on ${issue}` : 'a launch that names no session');
    if (!row && (!issue || /\d/.test(String(l.row)))) unread.push(`which row ${who} was started for (its \`row\` is ${quoted(l.row)})`);
    return { ...l, issue: issue ?? '', session, row: row ?? issue ?? String(l.row), at: time(l.at, `when ${who} was started`) };
  });

  const posts = list<RawPost>('updates', "the project's posted updates, where a pause typed in another session shows", () => true).flatMap((u): Post[] => {
    const at = past(u?.createdAt);
    if (typeof u?.body === 'string' && at) return [{ body: u.body, at }];
    if (typeof u?.body !== 'string' || isMemory(u.body)) unread.push(`an update as \`{ body, createdAt }\`, its time as Linear gives it (${quoted(typeof u?.body === 'string' ? u.createdAt : u)})`);
    return [];
  }).sort((a, b) => ms(b.at) - ms(a.at));

  // `all`: every run update the project has, so nothing older is left to ask for.
  const updatesSince = nameKey(given.updatesSince) === 'all' ? 'all' : clockTime(given.updatesSince);
  if (given.updatesSince !== undefined && !updatesSince) unread.push(`how far back the updates were read (\`updatesSince\` is ${quoted(given.updatesSince)}, neither a time nor "all")`);
  const mainMigrations = list<string>('mainMigrations', "main's migration files", (f) => typeof f === 'string');
  const heard = isObject(given.heard) && strings(Object.values(given.heard)) ? given.heard : undefined;
  if (given.heard !== undefined && !heard) unread.push("what the PM's messages mean: `heard` is an object, a message's id to words this reads");
  // Each row with the time it was typed: one with none could outrun a pause typed after it.
  const picked = isObject(given.picked)
    ? Object.entries(given.picked).map(([r, at]) => ({ name: rowOf(r) ?? issueOf(r) ?? (unread.push(`which row the PM picked (\`picked\` says ${quoted(r)})`), r), at: time(at, `when the PM named ${r}, in \`picked\``) }))
    : undefined;
  if (given.picked && !picked) unread.push('which rows the PM picked: `picked` is an object, each row to the time it was typed');
  const wakes = Array.isArray(given.wakes)
    ? entries<Wake>(given.wakes, 'what the sessions reported').map((w) => {
        const kind = nameKey(w.kind) as Wake['kind'];
        if (typeof w.session !== 'string') unread.push(`which session reported ${quoted(w.kind)} at ${w.at} (its \`session\`, in \`wakes\`)`);
        else if (!['stopped', 'merged', 'done'].includes(kind)) unread.push(`what ${w.session} reported (its \`kind\` is ${quoted(w.kind)}; stopped, merged or done)`);
        return { ...w, kind, session: sessionOf(w.session), at: time(w.at, `when ${w.session} reported`) };
      })
    : undefined;
  const cap = given.cap ?? undefined;
  const whole = /^\d+$/.test(String(cap));
  if (cap !== undefined && !whole) unread.push(`how many rows may run at once (\`cap\` is ${quoted(cap)}, no whole number)`);
  const runs = listIn(given.mainRuns, 'workflow_runs') as MainRun[] | undefined;
  // `list_triggers` keeps the message one level down, and calls its session and its time by other names.
  const triggers = listIn(given.triggers, 'data')?.map((t): Trigger => ({
    prompt: textIn(t.prompt, t.message, isObject(t.derived_state) ? t.derived_state.prompt : undefined), nextRunAt: clockTime(textIn(t.nextRunAt, t.next_run_at)),
    enabled: typeof t.enabled === 'boolean' ? t.enabled : undefined, session: sessionOf(textIn(t.session, t.persistent_session_id)),
  }));
  const checks = isObject(given.checkRuns) ? Object.entries(given.checkRuns).map(([n, x]) => [n, listIn(x, 'check_runs') as CheckRun[] | undefined] as const) : undefined;
  const checkRuns = checks && Object.fromEntries(checks.filter((x): x is [string, CheckRun[]] => !!x[1]));
  const applied = strings(given.appliedMigrations) ? given.appliedMigrations : undefined;
  if (given.appliedMigrations && !applied) unread.push('which migrations are in production (the `appliedMigrations` fact, a list of names)');
  // A session left out of this one is asked for by itself (go.ts), so it is not on the list below.
  const asked = isObject(given.needsAction) && Object.values(given.needsAction).every((x) => !x || typeof x === 'string') ? given.needsAction : undefined;
  if (given.needsAction && !asked) unread.push("what each session asks for (the `needsAction` fact: a session to get_session's own words, or to nothing)");
  const branches = strings(given.branches) ? given.branches.map((b) => b.replace(/^(?:refs\/heads\/|origin\/)/, '')) : undefined;
  const notes = Array.isArray(given.notes) ? given.notes.filter(isObject).map((n: Note & { headSha?: string }): Note => ({ session: sessionOf(n.session), sha: textIn(n.sha, n.headSha) ?? '', at: n.at })) : undefined;
  for (const [key, x] of Object.entries({ branches, triggers, notes, checkRuns })) if (!x) said.push(key);
  for (const [n, x] of checks ?? []) if (!x) said.push(`checkRuns of #${n}`);
  for (const n of notes ?? []) if (!n.sha) said.push(`the head sha of the note to ${n.session}`);
  if (isObject(given.triggers) && given.triggers.has_more === true) said.push('the rest of `triggers` (its answer says there is more)');
  // One whose time nobody can read is no booking: a look is booked beside it, and nothing waits on it.
  for (const t of triggers ?? []) if (t.enabled !== false && !t.nextRunAt && /^\/dispatch wake ·/.test(t.prompt ?? '')) said.push(`when the routine "${t.prompt!.slice(0, 60)}" runs`);

  return {
    facts: {
      ...given, now: now ?? clock, prs, issues, sessions, claims, launches, posts, updatesSince, mainMigrations, picked, wakes, notes, heard,
      needsAction: asked && bySession(asked), titles: isObject(given.titles) ? bySession(given.titles) : undefined,
      cap: whole ? Number(cap) : undefined, appliedMigrations: applied, mainRuns: runs, branches, triggers, checkRuns,
    },
    unread: [...new Set(unread)],
    said,
  };
}

const CLAIM_ALONE_MIN = 30; // longer than a launch takes, from its claim to the reply that names its session

// A session this one made for the project, by the tag on it or the branch in its prompt.
const onBranch = (branch: string | undefined, slugs: string[]) => !!branch && slugs.some((s) => new RegExp(`^claude/${s}-(?:pr\\d|adhoc)`).test(branch));
export const createdHere = (c: Created, slugs: string[]) => (c.slug ? slugs.includes(c.slug) : onBranch(c.branch, slugs));

// Every launch there is: the ones the dispatcher listed, the ones the project's updates carry, the
// ones this session made that no update holds yet, and the ones dispatch claimed an issue for,
// which a crash before the update leaves with nothing else to say so. One that is missed leaves its
// row free to start a second time. A launch on this project's branches is this project's whatever
// name it was given, and so is one for an issue of its page under a name nobody knows.
export function everyLaunch(i: {
  given: Launch[];
  posts: Post[]; // the run updates
  created: Created[];
  project: ProjectRef & { slugs: string[] };
  names: Map<string, string>; // the `nameKey` of each project's name and alias → its alias
  issues: string[]; // the page's
  claims: ClaimFact[];
  prs: PrFact[];
  now: string;
}): { launches: Launch[]; unread: string[] } {
  const { alias, slugs } = i.project;
  const known = new Set(i.names.values());
  const unread: string[] = [];
  const out = i.given.map((l) => ({ ...l, project: onBranch(l.branch, slugs) ? alias : i.names.get(nameKey(l.project)) ?? (i.issues.includes(l.issue) ? alias : l.project) }));
  const add = (l: Omit<Launch, 'project'>) => {
    // Two sessions are two launches, on one branch or not.
    const same = out.find((x) => (l.session && x.session ? x.session === l.session : !!l.branch && x.branch === l.branch));
    if (!same) out.push({ project: alias, ...l });
    // The line that names more rows holds more: `03 + 04` over `03`.
    else if (same.project === alias || !known.has(same.project)) Object.assign(same, { project: alias, session: same.session ?? l.session, branch: same.branch ?? l.branch, issue: same.issue || l.issue, how: same.how ?? l.how, row: l.row.split(' + ').includes(same.row) ? l.row : same.row });
  };
  // This session's own record of a start comes before what an update says of it.
  const here = i.created.filter((x) => createdHere(x, slugs) || (!x.slug && !!x.issue && i.issues.includes(x.issue)));
  for (const c of here) if (c.row || c.issue) add({ row: c.row ?? c.issue!, issue: c.issue ?? '', session: c.session, branch: c.branch, at: c.at });
  for (const p of i.posts) for (const l of parseLaunchLines(p.body)) add({ row: /^\d/.test(l.row) ? l.row : l.issue ?? l.row, issue: l.issue ?? '', session: l.session, branch: l.branch, at: utc(l.at) ?? p.at, how: l.how as Launch['how'] });
  // Its branch is the launch's, and its session's id stands in the reply under it.
  for (const c of i.claims.filter((x) => !x.released && onBranch(x.branch, slugs))) {
    if (c.session) add({ row: /-pr(\d{2}[a-z]?)-/.exec(c.branch)?.[1] ?? c.issue, issue: c.issue, session: c.session, branch: c.branch, at: c.at });
    else if (ms(i.now) - ms(c.at) > CLAIM_ALONE_MIN * 60_000 && !out.some((l) => l.branch === c.branch) && !i.prs.some((p) => p.headRef === c.branch))
      unread.push(`which session ${c.issue} was claimed for on ${c.branch}, at ${c.at}: its id is in the reply under the claim (into the claim's \`session\`). With none there, look for the session by its title in list_sessions, and only where there is none release the claim`);
  }
  for (const c of here) if (!out.some((x) => x.session === c.session)) unread.push(`which row ${c.session} was started for, here at ${c.at} (add it to \`launches\`)`);
  for (const l of out) if (!nameKey(l.project)) unread.push(`which project ${l.session ?? l.branch ?? `PR-${l.row}`} was started for (its \`project\` in \`launches\`)`);
  const placed = new Set(out.flatMap((l) => [l.session, l.branch]).filter((x): x is string => !!x));
  for (const p of i.posts) for (const line of unreadLaunches(p.body, placed)) unread.push(`which row started, in the update of ${p.at}: "${line}" (add it to \`launches\`)`);
  return { launches: out, unread };
}
