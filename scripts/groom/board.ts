// The board as facts, and the health card that opens every grooming run (CUL-3355).
//
// WHY THE CARD IS CODE. The old pass counted by hand in step 15 of 18, so the number the PM
// asked for came last and had no past. Every measure here is rebuilt from created and closed
// dates, so the trend needs no stored history: the same snapshot answers for today and for
// 30, 60 and 90 days ago.
//
// WHAT KEEPS IT HONEST. Setting an issue aside is not finishing it. `Not now` never counts as
// a close in the ratio, and it is printed on its own line, so a run cannot improve the
// headline by moving issues out of sight.
//
// STATED BLIND SPOTS (C-38): labels are read as they stand today, so a past value of a label
// measure (`Live harm`) misses one since relabelled; an issue reopened after a close reads as
// open for the whole time in between.

export type Issue = {
  id: string;
  title: string;
  description: string;
  priority: number; // Linear: 0 none, 1 urgent … 4 low
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  canceledAt: string | null;
  state: { name: string; type: string };
  labels: string[];
  project: string | null;
  projectState: string | null; // Linear's project status type
  milestone: string | null;
};

export const NOT_NOW = 'Not now';
export const FIX_PACK = 'Fix pack';
export const BEFORE_SHIP = 'Before we ship'; // the milestone /dispatch offers as rows
export const LIVE_HARM = 'Live harm';
export const WAITING = 'Waiting on PM';
const DAY = 86_400_000;
const OPEN = new Set(['triage', 'backlog', 'unstarted', 'started']);

export const isOpen = (i: Issue): boolean => OPEN.has(i.state.type);
export const hasLabel = (i: Pick<Issue, 'labels'>, name: string): boolean => i.labels.some((l) => l.toLowerCase() === name.toLowerCase());
export const ageDays = (i: Pick<Issue, 'createdAt'>, now: string): number => Math.floor((Date.parse(now) - Date.parse(i.createdAt)) / DAY);
const closedAt = (i: Issue): number => Date.parse(i.completedAt ?? i.canceledAt ?? '');
const setAside = (i: Issue): boolean => i.state.name.toLowerCase() === NOT_NOW.toLowerCase();

export type Reading = {
  open: number;
  opened: number; // in the 30 days before
  closed: number; // finished, cancelled or merged into another; never `Not now`
  setAside: number;
  ratio: number | null; // opened for each one closed
  oldShare: number; // share of the open board older than 30 days
  harmOpen: number;
  harmOld: number; // Live harm open longer than 30 days
};

export function readingAt(issues: Issue[], at: number): Reading {
  const from = at - 30 * DAY;
  const openThen = issues.filter((i) => Date.parse(i.createdAt) <= at && !(closedAt(i) <= at) && (isOpen(i) || Number.isFinite(closedAt(i))));
  const old = (i: Issue) => at - Date.parse(i.createdAt) > 30 * DAY;
  const left = issues.filter((i) => !isOpen(i) && closedAt(i) > from && closedAt(i) <= at);
  const opened = issues.filter((i) => Date.parse(i.createdAt) > from && Date.parse(i.createdAt) <= at).length;
  const closed = left.filter((i) => !setAside(i)).length;
  const harm = openThen.filter((i) => hasLabel(i, LIVE_HARM));
  return {
    open: openThen.length,
    opened,
    closed,
    setAside: left.length - closed,
    ratio: closed ? opened / closed : null,
    oldShare: openThen.length ? openThen.filter(old).length / openThen.length : 0,
    harmOpen: harm.length,
    harmOld: harm.filter(old).length,
  };
}

// The targets. 300 open is about one month of finished work at the December 2026 pace.
export const TARGET = { open: 300, ratio: 1, oldShare: 0.25, harmOld: 0 };

export type Measure = { name: string; now: string; past: string[]; target: string; ok: boolean; trend: 'better' | 'worse' | 'flat' };
export type Card = { headline: string; measures: Measure[]; readings: Reading[]; now: { unlabelled: number; waiting: number; fixPack: number; ready: number } };

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function healthCard(issues: Issue[], now: string): Card {
  const t = Date.parse(now);
  if (!Number.isFinite(t)) throw new Error('health: `now` is not a time');
  const readings = [0, 30, 60, 90].map((d) => readingAt(issues, t - d * DAY));
  const measure = (name: string, get: (r: Reading) => number | null, show: (x: number) => string, target: number, slack: number): Measure => {
    const xs = readings.map(get);
    const say = (x: number | null) => (x === null ? 'n/a' : show(x));
    const [a, b] = xs;
    const trend = a === null || b === null || Math.abs(a - b) <= slack ? 'flat' : a < b ? 'better' : 'worse';
    return { name, now: say(a), past: xs.slice(1).map(say), target: show(target), ok: a !== null && a <= target, trend };
  };
  const measures = [
    measure('Open issues', (r) => r.open, String, TARGET.open, 10),
    measure('Opened for each one closed, 30 days', (r) => r.ratio, (x) => x.toFixed(2), TARGET.ratio, 0.05),
    measure('Older than 30 days', (r) => r.oldShare, pct, TARGET.oldShare, 0.02),
    measure('Live harm open over 30 days', (r) => r.harmOld, String, TARGET.harmOld, 0),
  ];
  const better = measures.filter((m) => m.trend === 'better').length;
  const worse = measures.filter((m) => m.trend === 'worse').length;
  const onTarget = measures.filter((m) => m.ok).length;
  const state = onTarget === measures.length ? 'Healthy' : `${onTarget} of ${measures.length} on target`;
  const direction = better > worse ? 'getting better' : worse > better ? 'getting worse' : 'holding';
  const open = issues.filter(isOpen);
  return {
    headline: `${state}, ${direction}`,
    measures,
    readings,
    now: {
      unlabelled: open.filter((i) => !i.labels.length).length,
      waiting: open.filter((i) => hasLabel(i, WAITING)).length,
      fixPack: open.filter((i) => hasLabel(i, FIX_PACK)).length,
      ready: open.filter((i) => i.state.type === 'unstarted' && !hasLabel(i, WAITING)).length,
    },
  };
}

const ARROW = { better: '✅ better', worse: '🔻 worse', flat: 'flat' };

export function renderCard(c: Card): string {
  const r = c.readings[0];
  return [
    `**Backlog health: ${c.headline}**`,
    '',
    '| | Now | 30 days ago | 60 | 90 | Target | Trend |',
    '|---|---|---|---|---|---|---|',
    ...c.measures.map((m) => `| ${m.name} | **${m.now}** | ${m.past.join(' | ')} | ${m.target} | ${ARROW[m.trend]} |`),
    '',
    `Last 30 days: ${r.opened} opened, ${r.closed} closed, ${r.setAside} set aside. Now: ${c.now.waiting} waiting on you, ${c.now.fixPack} in the fix pack, ${c.now.ready} in Todo, ${c.now.unlabelled} with no label.`,
  ].join('\n');
}

// ---- which issues a run reads ---------------------------------------------------------

// Labels that mean harm, a clinical or privacy question, or a gate. The agents may add to
// this protection, never take it away (decide.ts).
const PROTECTED = /^(live harm|gate: ?(clinical|privacy|deploy)|ga gate|area: ?(privacy\/rls|correctness))$/i;
export const isProtected = (i: Pick<Issue, 'labels'>): boolean => i.labels.some((l) => PROTECTED.test(l.trim()));

const LIVE_PROJECT = new Set(['planned', 'started', 'paused', 'backlog']);
export const inFindings = (i: Issue): boolean => /found along the way/i.test(i.milestone ?? '');
// Where the old backlog was moved to in August 2026. Nobody planned what is in it, so it reads
// as loose work; counted as a project, its 160 issues would never be looked at.
const HOLDING = 'Legacy Backlog';
export const inLiveProject = (i: Issue): boolean => i.project !== null && i.project !== HOLDING && LIVE_PROJECT.has(i.projectState ?? '');

/** Projects that shipped work once and have finished nothing for 30 days, by what is left.
 *
 *  `quiet`: odds and ends. Most predate the findings milestone, so their leftovers read as
 *  planned work and no run ever looked.
 *  `paused`: half or more of what is left sits in a milestone, so somebody laid it out. App
 *  Store 1.2.0 stood still for 66 days, and its launch rows are no leftovers. */
export function stopped(issues: Issue[], now: string): { quiet: Set<string>; paused: Set<string> } {
  const last = new Map<string, number>();
  for (const i of issues) if (inLiveProject(i) && i.completedAt !== null) last.set(i.project as string, Math.max(last.get(i.project as string) ?? 0, Date.parse(i.completedAt)));
  const out = { quiet: new Set<string>(), paused: new Set<string>() };
  for (const [p, at] of last) {
    if (Date.parse(now) - at <= 30 * DAY) continue;
    const own = issues.filter((i) => i.project === p && isOpen(i) && !inFindings(i));
    const laidOut = own.filter((i) => i.milestone !== null).length;
    (laidOut > 0 && laidOut * 2 >= own.length ? out.paused : out.quiet).add(p);
  }
  return out;
}
export const quietProjects = (issues: Issue[], now: string): Set<string> => stopped(issues, now).quiet;

/** A row somebody planned: the project's own work, never the groomer's to move. In a quiet
 *  project only a numbered row (`PR-12 · …`) counts, and the rest are read. */
export const isPlanned = (i: Issue, quiet: Set<string>): boolean =>
  inLiveProject(i) && !inFindings(i) && (!quiet.has(i.project as string) || /^\W*PR-\d/i.test(i.title));

export type Pool = 'finds' | 'loose' | 'protected';

/** Issues with no home yet. Planned rows, started work and the PM's questions have one. */
export function poolOf(i: Issue, quiet: Set<string>): Pool | null {
  if (!isOpen(i) || i.state.type === 'started' || hasLabel(i, WAITING) || hasLabel(i, FIX_PACK) || hasLabel(i, 'Parked until its track starts')) return null;
  if (isPlanned(i, quiet)) return null;
  if (isProtected(i)) return 'protected';
  return inLiveProject(i) ? 'finds' : 'loose';
}

/** Harm first, then the newest finds, then the oldest loose work: new intake is sorted while
 *  the session that filed it is fresh, and the old pile is worked from its far end. What a
 *  run read in the last 60 days waits, or every run would start with the same ones. */
export function pickReads(all: Issue[], limit: number, now: string, readLately: Set<string> = new Set()): Issue[] {
  const quiet = quietProjects(all, now);
  const issues = all.filter((i) => !readLately.has(i.id));
  const num = (i: Issue) => Number(i.id.replace(/\D/g, ''));
  const by = (p: Pool) => issues.filter((i) => poolOf(i, quiet) === p);
  const harm = by('protected').sort((a, b) => Number(hasLabel(b, LIVE_HARM)) - Number(hasLabel(a, LIVE_HARM)) || num(a) - num(b));
  const finds = by('finds').sort((a, b) => num(b) - num(a));
  const loose = by('loose').sort((a, b) => num(a) - num(b));
  const third = Math.ceil(limit / 3);
  const out = [...harm.slice(0, third), ...finds.slice(0, third), ...loose.slice(0, third)];
  const rest = [...harm.slice(third), ...finds.slice(third), ...loose.slice(third)];
  return [...out, ...rest].slice(0, limit);
}

// ---- projects that can finish -----------------------------------------------------------

export type ProjectState = { project: string; planned: number; beforeShip: number; finds: number; harm: number; doneLast30: number; lastDone: string | null; verdict: 'finish' | 'moving' | 'paused' | 'stalled' | 'waiting' };

/** A project is finished when its planned rows and its Before we ship work are closed. What
 *  it merely found along the way moves to the fix pack or `Not now`; it never holds it open. */
export function projectStates(issues: Issue[], now: string): ProjectState[] {
  const by = new Map<string, Issue[]>();
  const { paused } = stopped(issues, now);
  for (const i of issues) if (i.project !== null && LIVE_PROJECT.has(i.projectState ?? '')) by.set(i.project, [...(by.get(i.project) ?? []), i]);
  const t = Date.parse(now);
  return [...by.entries()]
    .map(([project, all]): ProjectState => {
      const open = all.filter(isOpen);
      const finds = open.filter(inFindings);
      const own = open.filter((i) => !inFindings(i));
      const beforeShip = own.filter((i) => (i.milestone ?? '').toLowerCase() === BEFORE_SHIP.toLowerCase()).length;
      const doneLast30 = all.filter((i) => t - Date.parse(i.completedAt ?? '') <= 30 * DAY).length;
      const lastDone = all.reduce<string | null>((max, i) => (i.completedAt !== null && (max === null || i.completedAt > max) ? i.completedAt : max), null);
      return {
        project,
        planned: own.length - beforeShip,
        beforeShip,
        finds: finds.length,
        harm: finds.filter(isProtected).length,
        doneLast30,
        lastDone,
        verdict: lastDone === null ? 'waiting' : own.length === 0 ? 'finish' : doneLast30 ? 'moving' : paused.has(project) ? 'paused' : 'stalled',
      };
    })
    .sort((a, b) => a.project.localeCompare(b.project));
}
