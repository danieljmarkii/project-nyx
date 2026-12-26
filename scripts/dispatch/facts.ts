// The one door for what the dispatcher read (CUL-3367). Pure.
//
// WHY. The planner takes a fact nobody gave as "nothing there", which is the answer that starts a
// row. Its reviewers found nine ways to write a fact so that it said nothing at all: a pull
// request `MERGED`, a session `running`, a row written `1`, a time of `T24:10Z`, a list left out.
// So every fact comes through here first. One that can be read one way is put in the planner's own
// form; any other is named in `unread`, and nothing starts until it is given. What holds nothing
// is named in `said`, so no line below reads as if somebody had looked.

import type { MainRun } from './go.ts';
import type { ProjectRef } from './offer.ts';
import { normRow } from './page.ts';
import type { ClaimFact, IssueFact, Launch, PlanInput, PrFact, ProjectInput, SessionBucket } from './plan.ts';
import type { RunFacts } from './preflight.ts';
import { utc, type Created } from './record.ts';
import type { CheckRun, Note, Wake } from './stall.ts';
import { isMemory, parseLaunchLines, unreadLaunches, type Post, type RawPost, type Trigger } from './status.ts';
import type { Heard } from './typed.ts';
import { rowIn } from './words.ts';

type PageInput = ProjectInput & { descriptionFile?: string };

// facts.json, as the dispatcher writes it (cli.ts's header says what each one is).
export type Facts = Omit<PlanInput, 'project' | 'others' | 'go' | 'picks' | 'rollbacks' | 'allowlistKeys'> & {
  project: PageInput;
  others?: PageInput[];
  updates?: RawPost[];
  updatesSince?: string;
  branches?: string[];
  triggers?: Trigger[];
  unblock?: string[];
  index?: string;
  dispatcher?: string;
  teach?: string;
  picked?: string[];
  heard?: Heard;
  checkRuns?: Record<string, CheckRun[]>;
  headShas?: Record<string, string>;
  notes?: Note[];
  needsAction?: Record<string, string | null>;
  titles?: Record<string, string>;
  mainRuns?: MainRun[] | { workflow_runs: MainRun[] };
  run?: RunFacts;
};
export type Checked = Omit<Facts, 'updates' | 'mainRuns'> & { posts: Post[]; mainRuns?: MainRun[] };

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
export const FACTS_KEEP_MIN = 30;

const BUCKETS: Record<string, SessionBucket> = { working: 'working', blocked: 'blocked', review_ready: 'review_ready', completed: 'completed', failed: 'failed', gone: 'gone', archived: 'gone' };
// Linear's state names, and the types behind them.
const STATES: Record<string, string> = {
  triage: 'Triage', backlog: 'Backlog', todo: 'Todo', unstarted: 'Todo', 'in progress': 'In Progress', started: 'In Progress', 'in review': 'In Review',
  done: 'Done', completed: 'Done', canceled: 'Canceled', cancelled: 'Canceled', duplicate: 'Duplicate',
};
export const nameKey = (x: unknown) => String(x ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

// `1`, `PR-07`, `PR-07 + 08`: a row as the page writes it. `adhoc` stands for its issue.
export const rowOf = (s: unknown): string | undefined => {
  const parts = String(s ?? '').split('+').map((p) => rowIn(p.trim()));
  return parts.every(Boolean) ? parts.map((p) => normRow(p!)).join(' + ') : undefined;
};

export function checkFacts(given: Facts, clock: string): { facts: Checked; unread: string[]; said: string[] } {
  const unread: string[] = [];
  const said: string[] = [];
  const quoted = (x: unknown) => `"${String(x).slice(0, 60)}"`;
  // A time nobody can read counts as now, the answer that holds most, and is named.
  const time = (x: unknown, of: string): string => utc(x as string) ?? (unread.push(`${of} (${quoted(x)} is no time)`), clock);
  const list = <T>(key: 'prs' | 'claims' | 'launches' | 'mainMigrations' | 'updates', what: string): T[] => {
    const x = given[key] as unknown;
    if (Array.isArray(x)) return x as T[];
    unread.push(`${what} (the \`${key}\` fact, an empty list if there are none)`);
    return [];
  };

  const now = utc(given.now);
  const off = (ms(clock) - ms(now)) / 60_000;
  const again = "make step 1's reads again, with `now` from `date -u`";
  if (!now) unread.push(`when the facts were read (\`now\` is ${quoted(given.now)}): ${again}`);
  else if (off > FACTS_KEEP_MIN) unread.push(`anything after ${now}, ${Math.round(off)} minutes ago by this machine's clock: ${again}`);
  else if (off < -2) unread.push(`the facts' time, ${now}, is ahead of this machine's (${clock}): ${again}`);

  const prs = list<PrFact & { merged?: boolean }>('prs', 'every open pull request, and the merged ones').flatMap((p): PrFact[] => {
    const at = nameKey(p.state);
    const state = at === 'merged' || (at === 'closed' && (p.mergedAt || p.merged === true)) ? 'merged' : at === 'open' || at === 'closed' ? at : undefined;
    if (!state || !Number.isInteger(p.number) || typeof p.title !== 'string' || typeof p.headRef !== 'string') {
      unread.push(`pull request #${p.number ?? '?'}: its number, title, head branch and state (${quoted(p.state)}; open, merged or closed)`);
      return [];
    }
    const files = (p.files as unknown[] | undefined)?.map((f) => (isObject(f) ? f.filename : f));
    const when = (k: 'updatedAt' | 'mergedAt' | 'lastCommitAt') => (p[k] ? { [k]: time(p[k], `#${p.number}'s ${k}`) } : {});
    return [{ ...p, state, createdAt: time(p.createdAt, `when #${p.number} was opened`), updatedAt: undefined, mergedAt: undefined, lastCommitAt: undefined, ...when('updatedAt'), ...when('mergedAt'), ...when('lastCommitAt'), files: strings(files) ? files : undefined }];
  });

  // An issue read in part is held by its own row (plan.ts), so what is wrong is taken away here.
  const issues: Record<string, IssueFact> = {};
  if (!isObject(given.issues)) unread.push("every row's issue (the `issues` fact)");
  for (const [id, f] of Object.entries(isObject(given.issues) ? given.issues : {})) {
    const state = STATES[nameKey(f?.state)];
    if (!state) continue;
    const blocked = f.blockedBy as unknown[] | undefined;
    const whole = Array.isArray(blocked) && blocked.every((b) => isObject(b) && typeof b.id === 'string' && typeof b.open === 'boolean');
    issues[id.toUpperCase()] = { ...f, id: id.toUpperCase(), state, labels: strings(f.labels) ? f.labels : undefined, blockedBy: whole ? f.blockedBy : undefined };
  }

  const sessions: Record<string, SessionBucket> = {};
  for (const [id, b] of Object.entries(isObject(given.sessions) ? given.sessions : {})) {
    const bucket = BUCKETS[nameKey(b).replace(/ /g, '_')];
    if (bucket) sessions[id.replace(/^cse_/, 'session_')] = bucket; // any other is not read, and plan.ts asks for it
  }

  const claims = list<ClaimFact>('claims', "the newest claim on every row's issue").map((c) => ({ ...c, at: time(c.at, `when ${c.issue} was claimed`) }));
  const launches = list<Launch>('launches', "every project's launch lines").map((l) => ({
    ...l,
    row: rowOf(l.row) ?? (/^CUL-\d+$/i.test(String(l.row)) ? String(l.row).toUpperCase() : l.issue ?? String(l.row)),
    at: time(l.at, `when ${l.session ?? l.branch ?? `the launch of ${l.row}`} was started`),
  }));

  const posts = list<RawPost>('updates', "the project's posted updates, where a pause typed in another session shows").flatMap((u): Post[] => {
    const at = utc(u?.createdAt);
    if (typeof u?.body === 'string' && at) return [{ body: u.body, at }];
    if (typeof u?.body !== 'string' || isMemory(u.body)) unread.push(`an update as \`{ body, createdAt }\`, its time as Linear gives it (${quoted(typeof u?.body === 'string' ? u.createdAt : u)})`);
    return [];
  }).sort((a, b) => ms(b.at) - ms(a.at));

  const mainMigrations = list<string>('mainMigrations', "main's migration files");
  const heard = given.heard;
  if (heard !== undefined && !(isObject(heard) && Object.values(heard).every((v) => typeof v === 'string'))) unread.push("what the PM's messages mean: `heard` is an object, a message's id to words this reads");
  const picked = given.picked?.map((r) => rowOf(r) ?? String(r).toUpperCase());
  const wakes = Array.isArray(given.wakes) ? given.wakes.map((w: Wake) => ({ ...w, at: time(w.at, `when ${w.session} reported`) })) : undefined;
  for (const key of ['branches', 'triggers', 'notes', 'checkRuns', 'needsAction'] as const) if (!given[key]) said.push(key);

  return {
    facts: {
      ...given, now: now ?? clock, prs, issues, sessions, claims, launches, posts, mainMigrations, picked, wakes,
      heard: isObject(heard) ? heard : undefined,
      mainRuns: Array.isArray(given.mainRuns) ? given.mainRuns : given.mainRuns?.workflow_runs,
    },
    unread,
    said,
  };
}

// A session this one made for the project, by the tag on it or the branch in its prompt.
const onBranch = (branch: string | undefined, slugs: string[]) => !!branch && slugs.some((s) => new RegExp(`^claude/${s}-(?:pr\\d|adhoc)`).test(branch));
export const createdHere = (c: Created, slugs: string[]) => (c.slug ? slugs.includes(c.slug) : onBranch(c.branch, slugs));

// Every launch there is: the ones the dispatcher listed, the ones the project's updates carry, and
// the ones this session made that no update holds yet. One that is missed leaves its row free to
// start a second time. A launch on this project's branches, or for an issue of its page, is this
// project's, whatever name it was given.
export function everyLaunch(i: {
  given: Launch[];
  posts: Post[]; // the run updates
  created: Created[];
  project: ProjectRef & { slugs: string[] };
  names: Map<string, string>; // the `nameKey` of each project's name and alias → its alias
  issues: string[]; // the page's
}): { launches: Launch[]; unread: string[] } {
  const { alias, slugs } = i.project;
  const unread: string[] = [];
  const out = i.given.map((l) => ({ ...l, project: i.names.get(nameKey(l.project)) ?? (onBranch(l.branch, slugs) || i.issues.includes(l.issue) ? alias : l.project) }));
  const add = (l: Omit<Launch, 'project'>) => {
    const same = out.find((x) => (!!l.session && x.session === l.session) || (!!l.branch && x.branch === l.branch));
    if (!same) out.push({ project: alias, ...l });
    else if (same.project === alias) Object.assign(same, { session: same.session ?? l.session, branch: same.branch ?? l.branch });
  };
  for (const p of i.posts) for (const l of parseLaunchLines(p.body)) add({ row: /^\d/.test(l.row) ? l.row : l.issue ?? l.row, issue: l.issue ?? '', session: l.session, branch: l.branch, at: utc(l.at) ?? p.at, how: l.how as Launch['how'] });
  for (const c of i.created.filter((x) => createdHere(x, slugs))) {
    if (c.row || c.issue) add({ row: c.row ?? c.issue!, issue: c.issue ?? '', session: c.session, branch: c.branch, at: c.at });
    else if (!out.some((x) => x.session === c.session)) unread.push(`which row ${c.session} was started for, here at ${c.at} (add it to \`launches\`)`);
  }
  const known = new Set(out.flatMap((l) => [l.session, l.branch]).filter((x): x is string => !!x));
  for (const p of i.posts) for (const line of unreadLaunches(p.body, known)) unread.push(`which row started, in the update of ${p.at}: "${line}" (add it to \`launches\`)`);
  return { launches: out, unread };
}
