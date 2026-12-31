// The core first, then one wave (CUL-3386). Links is replayed whole through the planner, from its
// real page, dates and finds; the other projects of § 11.2 through the size rule, from its table.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { asksFor, shortReason } from './board.ts';
import { RECORD } from './fixtures/finds-replay.ts';
import { CORE, FINDS, SHIP } from './fixtures/links-wave.ts';
import { offerBlock } from './offer.ts';
import { parsePage, type Page } from './page.ts';
import { planDispatch, waitsFor, type Plan, type PlanInput } from './plan.ts';
import { kickoff } from './preflight.ts';
import type { Candidate } from './sort.ts';
import { coreOf, shipHold, waveLines, waveSize, type Wave } from './wave.ts';

const ME = '27452d8f-0000-0000-0000-000000000000';
const LINKS = fs.readFileSync(path.join(__dirname, 'fixtures/links.2026-12-18.page.md'), 'utf8');
const URL = 'https://linear.app/projectnyx/project/links-0123456789ab';
const PASS = ['CUL-3243', 'CUL-3244', 'CUL-3246', 'CUL-3247', 'CUL-3251']; // § 11.2, "Links, in plain terms"
// The readers' no to the rest of the harm, in each find's own words.
const UNUSUAL: Record<string, string> = {
  'CUL-3231': 'None of this is built yet',
  'CUL-3240': 'then backs out of the screen',
  'CUL-3241': 'the trigger is unlikely',
  'CUL-3250': 'Until you rule, the build ships the louder version',
  'CUL-3252': "if the phone's local database ever stalled on that write",
  'CUL-3260': 'If the log is removed in that gap',
  'CUL-3261': 'If an owner logs something while such a message is still up',
};
const ms = (x: string) => Date.parse(x);
const LANDED = CORE.map((c) => c.merged).sort().at(-1)!;
const plus = (at: string, h: number) => new Date(ms(at) + h * 3600_000).toISOString();

const candidate = (f: (typeof FINDS)[number], sorted: boolean, at: string): Candidate => {
  const holds = CORE.filter((c) => f.blocks.includes(c.issue));
  const untagged = !/Direction/.test(f.description);
  // Door 1 holds a harm find with no `blocks` to its go-live until dispatch writes one, the same run.
  const quiet = /Direction[^]*quiet|quiet[^]*Direction/i.test(f.description);
  return {
    ...f,
    open: !(holds.length > 0 && holds.every((c) => ms(c.started) <= ms(at))),
    inProject: true,
    relatedTo: ['CUL-3178'],
    keys: ['links'],
    arm: 'on',
    blocks: [...new Set([...f.blocks, ...(quiet ? ['CUL-3225'] : [])])],
    ...(untagged ? { reading: { kind: 'other' as const, quote: f.title } } : {}),
    milestone: sorted && PASS.includes(f.id) ? 'Before we ship' : 'Found along the way',
    labels: [...f.labels, ...(sorted && !PASS.includes(f.id) ? ['Fix pack'] : [])],
    ...(sorted && UNUSUAL[f.id] ? { unusual: { quote: UNUSUAL[f.id] } } : {}),
  };
};
// Home's fold was filed outside the project; a grooming run puts it in the project it is about.
const FOLD = { id: 'CUL-3246', title: "Home's day row can still fold a meal that carries a video or link into a run", createdAt: '2026-12-17T00:28:02.075Z', labels: [], priority: 4, blocks: [], description: 'TL;DR — plain English: a meal with a video can be folded away.\n\nDirection: neither' };
const ALL = [...FINDS, FOLD];

function links(at: string, over: Partial<PlanInput> = {}, sorted = false): Plan {
  const done = CORE.filter((c) => ms(c.merged) <= ms(at));
  const running = CORE.filter((c) => ms(c.started) <= ms(at) && ms(c.merged) > ms(at));
  const findings = ALL.filter((f) => ms(f.createdAt) <= ms(at)).map((f) => candidate(f, sorted, at));
  const page = parsePage(LINKS);
  const go = { session: 's', offer: 'o', go: 'g', at: '2026-12-16T14:00:00Z', listedAt: '2026-12-16T13:55:00Z', rows: page.rows.map((r) => ({ row: r.id, what: r.what })) };
  const issue = (id: string, state = 'Todo', blockedBy: { id: string; open: boolean }[] = []) => [id, { id, state, labels: [] as string[], blockedBy }] as const;
  return planDispatch({
    now: at,
    project: { name: "Links: attach what Culprit can't hold", description: LINKS, url: URL },
    prs: done.map((c) => ({ number: c.pr, title: `Links PR-${c.row}: ${c.issue}`, state: 'merged' as const, headRef: `claude/links-pr${c.row}-1`, createdAt: c.started, mergedAt: c.merged })),
    issues: Object.fromEntries([
      ...CORE.map((c) => issue(c.issue, done.includes(c) ? 'Done' : 'Todo', findings.filter((f) => f.blocks!.includes(c.issue)).map((f) => ({ id: f.id, open: f.open })))),
      ...Object.values(SHIP).map((i) => issue(i)),
      ...findings.map((f) => issue(f.id)),
    ]),
    claims: running.map((c) => ({ issue: c.issue, branch: `claude/links-pr${c.row}-1`, at: c.started, session: `s-${c.row}` })),
    sessions: Object.fromEntries(running.map((c) => [`s-${c.row}`, 'working' as const])),
    launches: running.map((c) => ({ project: 'Links', row: c.row, issue: c.issue, session: `s-${c.row}`, branch: `claude/links-pr${c.row}-1`, at: c.started, how: 'go' as const })),
    mainMigrations: [], appliedMigrations: [], wakes: [], go,
    findings, appConfig: { links: { enabled: false, allowlist: [ME] } }, allowlistKeys: ['links'], ownAccounts: [ME], goLives: { links: 'CUL-3225' },
    ...over,
  });
}
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();
const said = (p: Plan, start = p.waveStart) => waveLines(p.wave!, 'Links', { start }).join('\n');

describe('Links, replayed (Done when)', () => {
  it('its core is the 14 rows before the device pass, and the last three ship it', () => {
    const p = links(LANDED);
    expect(p.core).toMatchObject({ rows: CORE.map((c) => c.row), ship: ['06', '06b', '06c'], later: [], from: 'issue', sure: true });
    expect(p.wave!.size).toBe(10);
  });

  // Every moment something moved: a find filed, a row started, a row merged.
  const moments = [...ALL.map((f) => f.createdAt), ...CORE.flatMap((c) => [c.started, c.merged])].filter((t) => ms(t) < ms(LANDED)).sort();
  it('no fix that could wait is started or offered while a core row is left, and each one is named', () => {
    expect(moments.length).toBeGreaterThan(50);
    let waited = 0;
    let first = 0;
    for (const sorted of [false, true])
      for (const at of moments) {
        const p = links(at, { tried: '2026-12-16T00:00:00Z' }, sorted);
        expect(p.wave!.left.length).toBeGreaterThan(0);
        expect([at, p.waveStart, ids(p.wave!.ready), ids(p.wave!.ask)]).toEqual([at, [], [], []]);
        // What is offered, and what goes first, holds a row of the core.
        const offered = [...p.sort!.noRow.map((n) => n.id), ...p.wave!.first.map((x) => x.id), ...p.sort!.liveFixes.map((x) => x.id)];
        for (const id of offered) expect([id, CORE.some((c) => ALL.find((f) => f.id === id)!.blocks.includes(c.issue))]).toEqual([id, true]);
        first += offered.length;
        waited += p.wave!.waiting.length;
        const open = ALL.filter((f) => ms(f.createdAt) <= ms(at) && (sorted ? PASS.includes(f.id) : ['CUL-3243', 'CUL-3247'].includes(f.id)));
        for (const f of open) expect([at, f.id, ids(p.wave!.waiting).includes(f.id)]).toEqual([at, f.id, true]);
        // The core itself never waits for a fix, but one that holds it.
        for (const v of p.verdicts.filter((x) => p.core.rows.includes(x.row))) expect(v.reasons.filter((r) => /the wave|the core/.test(r))).toEqual([]);
      }
    expect(waited).toBeGreaterThan(50);
    expect(first).toBeGreaterThan(5);
  });

  it('harm that holds a core row is never told to wait for the core', () => {
    const p = links('2026-12-16T18:00:00Z');
    expect(ids(p.wave!.first)).toEqual(['CUL-3236', 'CUL-3239']);
    expect(said(p)).toMatch(/CUL-3236 .*: PR-04, .* wait for it\n CUL-3239 .*: PR-08 waits for it/);
    expect(ids(p.wave!.waiting)).not.toContain('CUL-3236');
  });

  it('says the core is done without being asked, and asks for the one try', () => {
    const p = links(LANDED);
    expect(said(p)).toContain(`The core is done: all 14 rows merged, the last ${LANDED}, then PR-06, PR-06b, PR-06c ship it`);
    expect(said(p)).toContain('Now the one pass at breaking it');
    expect(p.waveStart).toEqual([]);
    expect(p.verdicts.find((v) => v.row === '06')!.reasons).toContain('the wave: the one pass at breaking the core comes first');
  });

  it('a try from before the last row merged is not one', () => {
    expect(links(LANDED, { tried: plus(LANDED, -1) }).wave!.tried).toBeUndefined();
  });

  it('until the day’s finds are sorted only harm goes out', () => {
    const w = links(plus(LANDED, 5), { tried: plus(LANDED, 4) }).wave!;
    expect(w.unsorted).toContain('CUL-3244');
    expect(w.ready.every((x) => x.harm)).toBe(true);
    expect(w.finished).toBe(false);
  });

  it('opens with the five finds § 11.2 names, harm first, and nothing else', () => {
    const p = links(plus(LANDED, 5), { tried: plus(LANDED, 4) }, true);
    expect(ids(p.wave!.ready)).toEqual(PASS);
    expect(p.wave!.ready.map((x) => x.harm)).toEqual([true, true, true, false, false]);
    expect(p.waveStart).toEqual(p.wave!.ready.map((x) => x.id));
    expect(p.wave).toMatchObject({ ask: [], named: [], unsorted: [], harm: 3 }); // CUL-3251 asks for "one quiet line", and the sort reads that word as harm
    
    expect(said(p)).toContain('Start now, no word needed');
    // The rest of the harm is set aside by name, and the go-live waits for the wave.
    expect(p.wave!.aside.sort()).toEqual(Object.keys(UNUSUAL).sort());
    expect(p.verdicts.find((v) => v.row === '06')!.reasons[0]).toMatch(/^the wave: CUL-3243, .* not done$/);
  });

  it('without the readers’ no, that harm is in the wave too: nothing is set aside by silence', () => {
    const p = links(plus(LANDED, 5), { tried: plus(LANDED, 4), findings: ALL.map((f) => ({ ...candidate(f, true, LANDED), unusual: undefined })) }, true);
    expect(ids(p.wave!.ready)).toEqual(expect.arrayContaining(Object.keys(UNUSUAL)));
  });
});

// ---- the 17 projects ---------------------------------------------------------------------------

// § 11.2's table: core pieces, then the finds that pass and the harm among them, as the two readers
// differed. Weight is the eighteenth, counted after.
const TABLE: [string, number, [number, number], [number, number]][] = [
  ['Out of beta', 3, [0, 1], [0, 1]], ['Completion card', 4, [0, 0], [0, 0]], ['Colour fills and links', 5, [2, 2], [0, 0]],
  ['Mixed meals', 6, [8, 9], [2, 2]], ['Vet visits: after the visit', 6, [1, 2], [1, 2]], ['Clinical voice', 7, [5, 7], [4, 5]],
  ['Delight', 7, [0, 0], [0, 0]], ['Vet contacts', 8, [6, 6], [5, 5]], ['Every iPhone', 10, [5, 8], [0, 0]],
  ['Engines v3', 12, [6, 6], [5, 5]], ['Vet visits: corrected', 12, [5, 6], [4, 5]], ['Visit summary', 13, [11, 12], [8, 9]],
  ['App Store 1.2.0', 14, [4, 4], [2, 2]], ['Design system', 15, [2, 5], [1, 1]], ['Links', 15, [5, 5], [2, 3]],
  ['The FAB, round 2', 19, [0, 0], [0, 0]], ['Vet report v2', 24, [97, 119], [70, 91]],
];
const NOW = '2026-12-20T12:00:00Z';
const AT = '2026-12-19T12:00:00Z';
const small = (n: number, extra = '') => ['Alias: Small', '', '| PR | Issue(s) | What it is | After | Lane |', '|---|---|---|---|---|', ...Array.from({ length: n }, (_, k) => `| ${String(k + 1).padStart(2, '0')} | CUL-${100 + k} | Piece ${k + 1} | — | A |`), extra, '', `Done means (rows): ${Array.from({ length: n }, (_, k) => String(k + 1).padStart(2, '0')).join(', ')}${extra ? ', 90' : ''}`, '', 'Ship bar: all of it.'].join('\n');
const find = (n: number, over: Partial<Candidate> = {}): Candidate => ({
  id: `CUL-${5000 + n}`, title: `Find ${n}`, description: 'TL;DR — plain English: a find.\n\nDirection: neither', inProject: true, createdAt: '2026-12-18T00:00:00Z', open: true, labels: [],
  milestone: 'Before we ship', priority: 3, relatedTo: ['CUL-100'], keys: ['small'], arm: 'on', ...over,
});
const harm = (n: number, over: Partial<Candidate> = {}) => find(n, { description: 'TL;DR — plain English: a warning can hide.\n\nDirection: QUIET', milestone: 'Found along the way', blocks: ['CUL-900'], ...over });
const GO_LIVE = '| 90 | CUL-900 | Go live | — | release |';
function project(core: number, findings: Candidate[], over: Partial<PlanInput> = {}, extra = GO_LIVE): Plan {
  const description = small(core, extra);
  const page = parsePage(description);
  // Linear shows a relation from both ends, so the go-live is blocked by each open find that names it.
  const fact = (id: string, state = 'Todo') => [id, { id, state, labels: [] as string[], blockedBy: findings.filter((f) => f.open && f.blocks?.includes(id)).map((f) => ({ id: f.id, open: true })) }] as const;
  return planDispatch({
    now: NOW, project: { name: 'Small', description, url: URL },
    prs: page.rows.filter((r) => r.id !== '90').map((r, k) => ({ number: 800 + k, title: `Small PR-${r.id}: it`, state: 'merged' as const, headRef: `claude/small-pr${r.id}-1`, createdAt: AT, mergedAt: AT })),
    issues: Object.fromEntries([...page.rows.map((r) => fact(r.issues[0], r.id === '90' ? 'Todo' : 'Done')), ...findings.map((f) => fact(f.id))]),
    claims: [], sessions: {}, launches: [], mainMigrations: [], appliedMigrations: [], wakes: [], cap: 6,
    go: { session: 's', offer: 'o', go: 'g', at: AT, listedAt: AT, rows: page.rows.map((r) => ({ row: r.id, what: r.what })) },
    findings, appConfig: { small: false }, goLives: { small: 'CUL-900' }, tried: '2026-12-19T18:00:00Z',
    ...over,
  });
}
const launched = (id: string, at = '2026-12-19T19:00:00Z', session = 's1') => ({ project: 'Small', row: id, issue: id, session, branch: `claude/small-adhoc-${session}`, at, how: 'adhoc' as const });

describe('the 17 projects of § 11.2, through the size as ruled', () => {
  const asks = (k: 0 | 1) => TABLE.filter(([, core, pass, h]) => {
    const w = project(core, [...Array.from({ length: h[k] }, (_, n) => harm(n)), ...Array.from({ length: pass[k] - h[k] }, (_, n) => find(200 + n))]).wave!;
    // Nothing is lost: all that passes is in it or asked about, and every harm is in it.
    expect(w.ready.length + w.ask.length).toBe(pass[k]);
    expect(w.ready.filter((x) => x.harm).length).toBe(h[k]);
    return w.ask.length > 0 || h[k] > waveSize(core);
  }).map(([name]) => name);
  it('asks on three to four of them, as § 11.2 counted for two thirds, and only on Vet report v2 is harm alone past it', () => {
    expect(asks(0)).toEqual(['Mixed meals', 'Visit summary', 'Vet report v2']);
    expect(asks(1)).toEqual(['Mixed meals', 'Clinical voice', 'Every iPhone', 'Visit summary', 'Vet report v2']);
    expect(TABLE.filter(([, core, , h]) => h[1] > waveSize(core)).map(([n]) => n)).toEqual(['Vet report v2']);
  });
  it('Weight: two pieces, three of its five pass, which is the room it gets', () => {
    const w = project(2, [harm(1), harm(2), harm(3), harm(4, { description: 'TL;DR.\n\nDirection: QUIET\nTrigger: rare (timing)' }), harm(5, { description: 'TL;DR.\n\nDirection: QUIET\nTrigger: rare (timing)' })]).wave!;
    expect([w.size, w.ready.length, w.aside]).toEqual([3, 3, ['CUL-5004', 'CUL-5005']]);
  });
  it('two thirds, rounded up, never under three', () => {
    expect([1, 2, 4, 5, 6, 7, 14, 15, 24].map(waveSize)).toEqual([3, 3, 3, 4, 4, 5, 10, 10, 16]);
  });
});

describe('what the wave takes, asks about and leaves out by name', () => {
  const why = (p: Plan) => Object.fromEntries(p.wave!.named.map((x) => [x.id, x.why]));
  it('past the size the most serious go, and the rest are asked about once', () => {
    const p = project(3, [find(1, { priority: 4 }), find(2, { priority: 0 }), find(3, { priority: 2 }), find(4, { priority: 1 }), find(5, { priority: 3 })]);
    expect(p.wave!.ready.map((x) => x.id)).toEqual(['CUL-5004', 'CUL-5003', 'CUL-5005']);
    expect(p.wave!.ask.map((x) => x.id)).toEqual(['CUL-5001', 'CUL-5002']);
    expect(shipHold(p.wave!)).toContain('CUL-5001');
  });
  it('what went out already counts, so the wave never refills', () => {
    const out = [1, 2, 3].map((n) => find(n, { open: false }));
    const p = project(3, [...out, find(4)], { launches: [1, 2, 3].map((n) => launched(`CUL-${5000 + n}`)) });
    expect([p.wave!.ready, p.wave!.ask.map((x) => x.id)]).toEqual([[], ['CUL-5004']]);
    // One picked while the core was being built is no part of it.
    expect(project(3, [...out, find(4)], { launches: [launched('CUL-5001', '2026-12-18T01:00:00Z')] }).wave!.taken).toEqual([]);
  });
  it('a landed core offers the phone build with a large wave open, and names the harm', () => {
    const many = Array.from({ length: 40 }, (_, n) => harm(n));
    for (const tried of [undefined, '2026-12-19T18:00:00Z']) {
      const p = project(3, [...many, find(90)], { tried });
      expect(p.wave!.left).toEqual([]);
      expect(said(p)).toMatch(/^The core is done: .*Offer the PM the phone build this hour.*Nothing still open holds that offer\.\nHarm fixes still open, to name in the offer \(40\): CUL-5000, CUL-5001, /);
      expect(said(p)).not.toMatch(/not done|no wave/);
      // The offer is of a build to try. Going live still waits for the harm.
      expect(p.verdicts.find((v) => v.row === '90')!.reasons.at(-1)).toMatch(/^the wave: /);
    }
    // Harm set aside is open in that build too.
    expect(project(3, [harm(1, { unusual: { quote: 'a warning can hide' } })]).wave!.harmOpen).toEqual(['CUL-5001']);
    expect(said(project(3, [find(1)]))).not.toContain('Harm fixes still open');
    expect(said(project(3, many, { rollbacks: [{ pr: 800, at: NOW }] }))).not.toContain('phone build');
  });
  it('harm alone past the size all goes out', () => {
    const p = project(3, [1, 2, 3, 4].map((n) => harm(n)));
    expect(p.wave).toMatchObject({ harm: 4 });
    expect(p.wave!.ready.length).toBe(4);
    expect(said(p)).toContain('4 harm in all. Harm past the size goes out too');
  });
  it('every Before we ship find is in it or named with why not', () => {
    const page = small(3, GO_LIVE) + '\n\nCUL-5006 is a thing we know.';
    const all = [find(1, { labels: ['Waiting on PM'] }), find(2, { skipped: true }), find(3), find(4), find(5, { createdAt: '2026-10-01T00:00:00Z' }), find(6), find(7), harm(8, { skipped: true })];
    const base = project(3, all);
    const issues = { ...Object.fromEntries(all.map((c) => [c.id, { id: c.id, state: 'Todo', labels: [] as string[], blockedBy: [] as { id: string; open: boolean }[] }])) };
    const p = project(3, all, {
      project: { name: 'Small', description: page, url: URL },
      issues: { 'CUL-900': { id: 'CUL-900', state: 'Todo', labels: [], blockedBy: [] }, ...issues, 'CUL-5003': { ...issues['CUL-5003'], blockedBy: [{ id: 'CUL-77', open: true }] }, 'CUL-5007': { id: 'CUL-5007', state: 'Todo' } },
      launches: [launched('CUL-5004')], sessions: { s1: 'completed' },
    });
    expect(base.wave!.named.map((x) => x.id)).toEqual(['CUL-5001', 'CUL-5002', 'CUL-5005', 'CUL-5008']);
    expect(p.wave!.ready).toEqual([]);
    expect(why(p)).toEqual({
      'CUL-5001': 'it waits for your answer ("go CUL-5001" starts it)',
      'CUL-5002': 'you left it out',
      'CUL-5003': 'it waits for CUL-77',
      'CUL-5004': 'started 2026-12-19T19:00:00Z, and that session ended with it open ("go CUL-5004" starts it again)',
      'CUL-5005': 'it was filed before October 3, so the sort does not read it',
      'CUL-5006': 'the page names it, in no row: dispatch reads that line first',
      'CUL-5007': 'its labels and what blocks it were not read (add it to `issues`, with `labels` and `blockedBy`)',
      'CUL-5008': 'you left it out, and it is harm, so the ship step still waits for it',
    });
    for (const id of Object.keys(why(p))) expect(said(p)).toContain(id);
    expect(p.wave!.named.filter((x) => !x.holds).map((x) => x.id)).toEqual(['CUL-5002']);
  });
  it('a find from while the wave ran waits, unless a fix caused it or it is harm', () => {
    const late = '2026-12-19T22:00:00Z';
    const p = project(6, [find(1, { open: false }), find(2, { createdAt: late }), find(3, { createdAt: late, description: 'TL;DR.\n\nDirection: neither\nOrigin: diff' }), harm(4, { createdAt: late })], { launches: [launched('CUL-5001')] });
    expect(ids(p.wave!.ready)).toEqual(['CUL-5003', 'CUL-5004']);
    expect(p.wave!.named).toEqual([expect.objectContaining({ id: 'CUL-5002', holds: false })]);
  });
  it('one an owner can meet today is in it too, and no reading sets that aside', () => {
    const live = harm(1, { liveSurfaces: ['the report'], unusual: { quote: 'a warning can hide' } });
    expect(project(3, [live]).wave).toMatchObject({ aside: [], ready: [expect.objectContaining({ id: 'CUL-5001' })] });
    expect(project(3, [harm(1, { unusual: { quote: 'a warning can hide' } })]).wave!.aside).toEqual(['CUL-5001']);
    expect(project(3, [harm(1, { unusual: { quote: 'words that are not in it' } })]).wave!.aside).toEqual([]);
    expect(project(3, [harm(1, { unusual: { quote: 'a' } })]).wave!.aside).toEqual([]);
  });
});

// Record's core of 20 landed on December 29 at 1:03 PM Chicago. The offer went out 21 hours later.
it('Record, at the hour its core landed: the build is offered with every harm find then open', () => {
  const landed = '2026-12-29T19:03:00Z';
  const at = (s: string) => `2026-${s.slice(1)}:00Z`;
  const open = RECORD.map((l) => l.split('|')).flatMap(([n, dir, , labels, spans]) => {
    const then = spans.split(' ').filter((s) => ms(at(s)) <= ms(landed));
    if (!then.length || /^[DC]/.test(then.at(-1)!)) return [];
    return [find(0, { id: `CUL-${n}`, createdAt: at(then[0]), milestone: 'Found along the way', labels: labels.split(',').filter(Boolean), description: `TL;DR.\n\nDirection: ${{ Q: 'QUIET', L: 'LOUD', N: 'neither' }[dir]}` })];
  });
  const base = project(20, open, { now: landed, tried: undefined });
  expect(base.wave!.harmOpen.length).toBeGreaterThan(waveSize(20));
  expect(said(base)).toContain(`The core is done: all 20 rows merged`);
  expect(said(base)).toContain('Offer the PM the phone build this hour');
  for (const id of base.wave!.harmOpen) expect(said(base).split('\n')[1]).toContain(id);
});

describe('the ship step', () => {
  const row = (p: Plan) => p.verdicts.find((v) => v.row === '90')!;
  it('goes when the wave is over, and not before', () => {
    expect(row(project(3, [])).reasons).toEqual([]);
    expect(row(project(3, [])).ready || project(3, []).goHeld.some((h) => h.row === '90')).toBe(true); // what is left is its own note
    expect(row(project(3, [find(1)])).reasons).toEqual(['the wave: CUL-5001 not done']);
    expect(row(project(3, [], { tried: undefined })).reasons).toEqual(['the wave: the one pass at breaking the core comes first']);
    expect(row(project(3, [find(1, { milestone: 'Found along the way' })])).reasons).toEqual(['the wave: 1 find not sorted']);
    expect(row(project(3, [], { findings: undefined })).reasons).toEqual(['the wave: what is left to fix was not read (`findings`)']);
  });
  it('waits while a find is left out for a reason somebody can clear, and not for one the PM left out', () => {
    expect(row(project(3, [find(1, { labels: ['Waiting on PM'] })])).reasons).toEqual(['the wave: CUL-5001 not done']);
    expect(row(project(3, [find(1, { skipped: true })])).reasons).toEqual([]);
  });
  it('a find nobody has sorted holds back the rest, never the harm', () => {
    const p = project(3, [find(1), harm(2), find(3, { milestone: 'Found along the way' })]);
    expect([p.waveStart, ids(p.wave!.waiting), p.wave!.unsorted]).toEqual([['CUL-5002'], ['CUL-5001'], ['CUL-5003']]);
  });
  const holdsWave = (p: Plan) => row(p).reasons.filter((x) => !/^its issue waits/.test(x));
  it('waits for the PM’s yes to harm set aside, once, and their skip is that yes, relation and all', () => {
    const aside = harm(1, { unusual: { quote: 'a warning can hide' } });
    expect(holdsWave(project(3, [aside]))).toEqual(['your yes to ship with CUL-5001 open']);
    expect(said(project(3, [aside]))).toContain('"skip CUL-NNN" is their yes');
    const yes = project(3, [{ ...aside, skipped: true, skippedAt: '2026-12-19T20:00:00Z' }]);
    expect([row(yes).reasons, row(yes).holds]).toEqual([[], []]);
    expect(said(yes)).toContain('The PM said yes to ship with these open: CUL-5001');
    // Another find that blocks it still does.
    expect(row(project(3, [{ ...aside, skipped: true, skippedAt: '2026-12-19T20:00:00Z' }, harm(2)])).reasons).toEqual(['its issue waits: CUL-900 is blocked by CUL-5002', 'the wave: CUL-5002 not done']);
  });
  it('a skip from before they were asked, or with no time, is no yes', () => {
    const rare = harm(1, { description: 'TL;DR.\n\nDirection: QUIET\nTrigger: rare (timing)', keys: [], blocks: [], skipped: true });
    for (const c of [rare, { ...rare, skippedAt: '2026-12-19T17:00:00Z' }]) expect(row(project(3, [c])).reasons).toEqual(['your yes to ship with CUL-5001 open']);
  });
  it('a core row whose merge was undone opens the core again', () => {
    const p = project(3, [find(1)], { rollbacks: [{ pr: 800, at: NOW }] });
    expect([p.wave!.left, p.waveStart]).toEqual([['01'], []]);
  });
  it('the wave takes only the slots its rows leave, and one file at a time', () => {
    expect(project(6, [1, 2, 3, 4].map((n) => find(n)), { cap: 2 }).waveStart).toEqual(['CUL-5001', 'CUL-5002']);
    const same = (n: number) => find(n, { description: 'TL;DR in `lib/a.ts`.\n\nDirection: neither' });
    expect(project(6, [same(1), same(2), find(3)]).waveStart).toEqual(['CUL-5001', 'CUL-5003']);
  });
});

it('the Board asks for the two things only the PM can say, and names the hold in a few words', () => {
  const past = project(3, [1, 2, 3, 4].map((n) => find(n)));
  expect(asksFor(past, { live: true })[0]).toBe('which of 1 more fix go out, past the 3 the wave holds: CUL-5004 ("go CUL-5004" starts one)');
  const aside = project(3, [harm(1, { unusual: { quote: 'a warning can hide' } })]);
  expect(asksFor(aside, { live: true })[0]).toBe('a yes to ship with CUL-5001 open ("skip CUL-5001")');
  expect(['the wave: CUL-1 not done', 'the core: PR-01, PR-02 not merged', 'your yes to ship with CUL-1 open'].map(shortReason)).toEqual(['the wave of fixes', 'the core (PR-01, PR-02)', 'your yes on CUL-1']);
});

describe('what let a find go by, in review (each released the go-live)', () => {
  const row = (p: Plan) => p.verdicts.find((v) => v.row === '90')!;
  const at = (h: string) => `2026-12-19T${h}:00:00Z`; // the core landed at 12, the try was posted at 18
  it('a fix that went out before the try does not open the wave, so what the try found is in it', () => {
    const p = project(3, [find(1, { open: false }), find(2, { createdAt: at('15') }), find(3, { createdAt: at('15'), milestone: 'Found along the way' })], { launches: [launched('CUL-5001', at('13'))] });
    expect([ids(p.wave!.waiting), p.wave!.unsorted, p.wave!.taken]).toEqual([['CUL-5002'], ['CUL-5003'], ['CUL-5001']]);
    expect(row(p).reasons).toEqual(['the wave: CUL-5002 not done']);
  });
  it('harm with no tag is harm in Before we ship too', () => {
    const lost = { description: 'TL;DR. A saved weight is lost.', relatedTo: [], blocks: ['CUL-900'] };
    for (const over of [{ ...lost, harm: 'loss' as const }, lost]) {
      const p = project(3, [find(1, { ...over, skipped: true })]);
      expect(p.wave!.named).toEqual([expect.objectContaining({ harm: true, holds: true })]);
      expect(row(p).ready).toBe(false);
    }
  });
  it('a late find that a fix caused, or that reaches an owner, holds it, sorted or not', () => {
    const late = (over: Partial<Candidate>) => project(6, [find(1, { open: false }), find(2, { createdAt: at('22'), ...over })], { launches: [launched('CUL-5001')] });
    expect(late({ milestone: 'Found along the way', description: 'TL;DR.\n\nDirection: neither\nOrigin: diff' }).wave!.unsorted).toEqual(['CUL-5002']);
    expect(ids(late({ labels: ['Regression'] }).wave!.ready)).toEqual(['CUL-5002']);
    expect(ids(late({ liveSurfaces: ['the report'] }).wave!.ready)).toEqual(['CUL-5002']);
    expect(late({}).wave!.finished).toBe(true);
  });
  it('a go-live is one by its issue, whatever its title says; and by many titles', () => {
    const p = project(3, [find(1)], {}, '| 90 | CUL-900 | Say hello | — | ops |');
    expect([p.core.ship, row(p).reasons]).toEqual([['90'], ['the wave: CUL-5001 not done']]);
    const HEAD = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | A | — | a |\n';
    const ship = (what: string) => coreOf(parsePage(`${HEAD}| 02 | CUL-2 | ${what} | PR-01 | ops |\n\nDone means (rows): 01, 02`), () => []).ship.length;
    for (const x of ['Turn it on for every owner', 'Switch on for all owners', 'Release to everyone', 'Submit to the App Store', 'Launch', 'GA: flip links on', 'Roll out to all users', 'Cut 1.4.0 and submit it', 'Your check on the phone', 'Noticed GA flip']) expect([x, ship(x)]).toEqual([x, 1]);
    for (const x of ['The export works for every account size', 'Launch the picker from the sheet', 'The accessibility floor before GA lands', 'Go through the list']) expect([x, ship(x)]).toEqual([x, 0]);
  });
  it('one left off the path is held as well', () => {
    const p = project(3, [find(1)], { project: { name: 'Small', description: small(3, GO_LIVE).replace(', 90', ''), url: URL } });
    expect([p.core.ship, row(p).reasons]).toEqual([['90'], [expect.stringContaining('a "Ships at (row):" line'), 'the wave: CUL-5001 not done']]);
  });
  it('with no row that ships it, dispatch is told to say which does, or that none does', () => {
    const none = (line = '') => project(3, [find(1)], { goLives: {}, project: { name: 'Small', description: `${small(3)}\n${line}`, url: URL } });
    expect(none().settle.map((x) => x.what).join()).toContain('write `Ships at (row): <NN>`');
    expect(said(none())).toContain('no row reads as the one that ships it');
    expect(none('Ships at (row): none').settle).toEqual([]);
    expect(none('Ships at (row): none').core).toMatchObject({ rows: ['01', '02', '03'], ship: [], later: [], from: 'page', sure: true });
  });
  it('a row that waits for a fix through another issue is never told to wait for each other', () => {
    const open = (over: Partial<PlanInput>, extra: Candidate[] = [], after = '—') => project(3, [find(1), ...extra], { rollbacks: [{ pr: 800, at: NOW }], project: { name: 'Small', description: small(3, GO_LIVE).replace('| Piece 1 | — |', `| Piece 1 | ${after} |`), url: URL }, ...over });
    const issue = (id: string, on: string[] = []) => ({ [id]: { id, state: 'Todo', labels: [], blockedBy: on.map((x) => ({ id: x, open: true })) } });
    expect(ids(open({}, [], 'CUL-5001 merged').wave!.first)).toEqual(['CUL-5001']);
    expect(ids(open({ issues: { ...issue('CUL-100', ['CUL-5001']), ...issue('CUL-5001') } }).wave!.first)).toEqual(['CUL-5001']);
    expect(ids(open({ issues: { ...issue('CUL-100', ['CUL-77']), ...issue('CUL-77', ['CUL-5001']), ...issue('CUL-5001') } }).wave!.first)).toEqual(['CUL-5001']);
    expect(ids(open({}).wave!.waiting)).toEqual(['CUL-5001']);
  });
  it('the go-live’s own issue is no fix it waits for, and a fix that waits for it is named as the loop it is', () => {
    expect(project(3, [harm(1, { id: 'CUL-900', labels: ['Gate: clinical'], blocks: [] })]).wave!.named).toEqual([]);
    const issue = (id: string, on: string[] = []) => ({ [id]: { id, state: 'Todo', labels: [], blockedBy: on.map((x) => ({ id: x, open: true })) } });
    expect(project(3, [find(1)], { issues: { ...issue('CUL-900'), ...issue('CUL-5001', ['CUL-900']) } }).wave!.named[0].why).toContain('PR-90, which that is, waits for the wave');
  });
  it('a core that is undone and lands again opens no second wave', () => {
    const out = [1, 2, 3].map((n) => find(n, { open: false }));
    const p = project(3, [...out, find(4)], { launches: [1, 2, 3].map((n) => launched(`CUL-${5000 + n}`)), prs: ['01', '02', '03'].map((r, k) => ({ number: 800 + k, title: `Small PR-${r}: it`, state: 'merged' as const, headRef: `claude/small-pr${r}-1`, createdAt: AT, mergedAt: r === '01' ? at('21') : AT })), tried: at('22'), triedFirst: at('18') });
    expect([p.wave!.taken.length, p.wave!.ready, p.wave!.ask.map((x) => x.id)]).toEqual([3, [], ['CUL-5004']]);
  });
  it('while the core is open, harm set aside is named, and old harm nobody read goes first', () => {
    const p = project(3, [harm(1, { unusual: { quote: 'a warning can hide' } }), harm(2, { createdAt: '2026-10-01T00:00:00Z', liveSurfaces: ['the report'] })], { rollbacks: [{ pr: 800, at: NOW }] });
    expect(said(p)).toContain('set aside with its label: CUL-5001');
    expect(ids(p.wave!.first)).toEqual(['CUL-5002']);
  });
  it('a tag is no reader’s answer', () => {
    expect(project(3, [harm(1, { unusual: { quote: 'Direction: QUIET' } })]).wave!.aside).toEqual([]);
  });
});

describe('what the second review let by', () => {
  const at = (h: string) => `2026-12-19T${h}:00:00Z`;
  const of = (p: Plan, id: string) => p.verdicts.find((v) => v.row === id)!;
  const paged = (extra: string, means: string, line: string, finds: Candidate[], over: Partial<PlanInput> = {}) => {
    const description = small(3, extra).replace(/, 90$/m, means) + `\n\n${line}`;
    const p = parsePage(description);
    return project(3, finds, { project: { name: 'Small', description, url: URL }, issues: Object.fromEntries([...p.rows.flatMap((r) => r.issues), ...finds.map((f) => f.id)].map((id) => [id, { id, state: Number(id.slice(4)) < 200 ? 'Done' : 'Todo', labels: [], blockedBy: [] }])), ...over });
  };
  it('a find that a row after the go-live builds is named, and holds it', () => {
    for (const over of [{}, { liveSurfaces: ['x'] }, { description: 'TL;DR.\n\nDirection: QUIET\nTrigger: rare (timing)', keys: [], blocks: [] }, { description: 'TL;DR.\n\nDirection: neither', milestone: 'Before we ship', blocks: [] }]) {
      const p = paged(`${GO_LIVE}\n| 91 | CUL-5001 | The warning shows again | PR-90 | A |`, ', 90, 91', 'Ships at (row): 90', [harm(1, over)]);
      expect(p.wave!.named).toEqual([expect.objectContaining({ id: 'CUL-5001', holds: true, why: expect.stringContaining('PR-91 builds it, after the ship step') })]);
      expect(of(p, '90').reasons).toContain('the wave: CUL-5001 not done');
    }
    // One in the go-live's own row holds nothing: it is that row.
    const own = paged('| 90 | CUL-900, CUL-5001 | Go live | — | release |', ', 90', '', [harm(1)]);
    expect(own.wave!.named).toEqual([expect.objectContaining({ id: 'CUL-5001', holds: false })]);
  });
  it('on a guess, no row that may ship it goes past an open find, whatever its title', () => {
    const guess = (extra: string, means: string, finds = [find(1)], line = '') => paged(extra, means, line, finds, { goLives: {} });
    const p = guess('| 90 | CUL-900 | Enable links for all owners | — | ops |', ', 90');
    expect(of(p, '90').reasons).toEqual([expect.stringContaining('a "Ships at (row):" line on the page')]);
    expect(p.settle.map((x) => x.what).join()).toContain('nothing certain says which row ships the project');
    // Nor where another row reads as the one.
    const masked = guess('| 90 | CUL-900 | Enable links for all owners | — | ops |\n| 91 | CUL-901 | Delete the links flag | PR-90 | ops |', ', 90, 91');
    expect([masked.core.ship, masked.launch, of(masked, '90').reasons.length]).toEqual([['91'], [], 1]);
    expect(said(masked)).not.toContain('Ships at (row): 91');
    // The line settles it, and so does having no find.
    expect(of(guess('| 90 | CUL-900 | Enable links for all owners | — | ops |', ', 90', [find(1)], 'Ships at (row): 90'), '90').reasons).toEqual(['the wave: CUL-5001 not done']);
    expect(of(guess('| 90 | CUL-900 | Enable links for all owners | — | ops |', ', 90', []), '90').reasons).toEqual([]);
  });
  it('a go-live by its issue is the ship step whatever comes after it, or the line says', () => {
    const after = paged(`${GO_LIVE}\n| 92 | CUL-902 | Read how owners use it | PR-90 | A |\n| 91 | CUL-901 | Delete the links flag | PR-92 | A |`, ', 90, 92, 91', '', [harm(1)]);
    expect([after.core.ship, of(after, '90').reasons]).toEqual([['90', '92', '91'], ['the wave: CUL-5001 not done']]);
    const none = paged(GO_LIVE, ', 90', 'Ships at (row): none', [harm(1)]);
    expect([none.core.ship, none.settle.map((x) => x.what).join()]).toEqual([['90'], expect.stringContaining('leaves out PR-90')]);
    const other = paged(`${GO_LIVE}\n| 91 | CUL-901 | The device pass | PR-01, PR-02, PR-03 | A |`, ', 90, 91', 'Ships at (row): 91', [harm(1)]);
    expect([other.core.ship.sort(), other.core.rows, other.core.later, other.settle.length]).toEqual([['90', '91'], ['01', '02', '03'], [], 1]);
  });
  it('a fix that was rolled back is a find again, though its issue still says Done', () => {
    const pr = (n: number, title: string, mergedAt: string) => ({ number: n, title, state: 'merged' as const, headRef: `claude/x-${n}`, createdAt: AT, mergedAt });
    const p = project(3, [harm(1, { open: false })], { launches: [launched('CUL-5001')], prs: [...['01', '02', '03'].map((r, k) => pr(800 + k, `Small PR-${r}: it`, AT)), pr(850, 'Small: the warning (CUL-5001)', at('20'))], rollbacks: [{ pr: 850, at: at('22') }] });
    expect(p.wave!.named).toEqual([expect.objectContaining({ id: 'CUL-5001', holds: true, why: expect.stringContaining('its fix, #850, was rolled back') })]);
    expect(of(p, '90').reasons).toEqual(['the wave: CUL-5001 not done']);
  });
  it('a core row that waits through a row off the path, or for harm set aside, says so', () => {
    const undone = { rollbacks: [{ pr: 800, at: NOW }] };
    const through = project(3, [find(1, { blocks: ['CUL-970'] })], { ...undone, project: { name: 'Small', description: small(3, `${GO_LIVE}\n| 70 | CUL-970 | A tool | — | B |`).replace('| Piece 1 | — |', '| Piece 1 | PR-70 |'), url: URL } });
    expect(ids(through.wave!.first)).toEqual(['CUL-5001']);
    const aside = project(3, [harm(1, { blocks: ['CUL-900', 'CUL-100'], unusual: { quote: 'a warning can hide' } })], undone);
    expect([ids(aside.wave!.first), aside.wave!.aside]).toEqual([['CUL-5001'], []]);
  });
  it('a page with no Done means line says what holds its go-live', () => {
    const p = project(3, [find(1)], { project: { name: 'Small', description: small(3, GO_LIVE).replace(/Done means.*/, ''), url: URL } });
    expect(of(p, '90').reasons).toEqual([expect.stringContaining('a "Ships at (row):" line'), "the core: the page's Done means (rows): line names no row that comes before it"]);
  });
});

describe('what the look at that fix let by', () => {
  const at = (h: string) => `2026-12-19T${h}:00:00Z`;
  const of = (p: Plan, id: string) => p.verdicts.find((v) => v.row === id)!;
  const told = (p: Plan) => p.settle.map((x) => x.what).join('\n');
  const run = (extra: string, means: string, line: string, over: Partial<PlanInput> = {}, finds = [harm(1, { blocks: [] })]) => {
    const description = small(3, extra).replace(/, 90$/m, means) + `\n\n${line}`;
    const all = [...parsePage(description).rows.flatMap((r) => r.issues), ...finds.map((f) => f.id)];
    return project(3, finds, { goLives: {}, appConfig: { small: false }, project: { name: 'Small', description, url: URL }, issues: Object.fromEntries(all.map((id) => [id, { id, state: Number(id.slice(4)) < 200 ? 'Done' : 'Todo', labels: [], blockedBy: [] }])), ...over });
  };
  const LIVE = '| 90 | CUL-900 | Go live | — | release |';
  it('a line that names a row off the path is followed there, and one that names no row is no line', () => {
    const off = run(LIVE, '', 'Ships at (row): 90');
    expect([off.core.ship, off.core.sure, of(off, '90').reasons]).toEqual([['90'], true, ['the wave: CUL-5001 not done']]);
    expect(coreOf({ ...parsePage(small(3)), shipsAt: ['77'] }, () => []).sure).toBe(false);
    const wrong = run(`${LIVE}\n| 95 | CUL-905 | Later thing | — | A |`, ', 90', 'Ships at (row): 95');
    expect([of(wrong, '90').reasons, told(wrong)]).toEqual([['the wave: CUL-5001 not done'], expect.stringContaining('leaves out PR-90')]);
  });
  it('on a guess nothing on the page starts while a find is open, whatever comes after what', () => {
    for (const what of ['Go live', 'Enable links for all owners', 'Ship it']) {
      const p = run(`| 90 | CUL-900 | ${what} | — | ops |\n| 91 | CUL-901 | Read how owners use it | PR-90 | A |`, ', 90, 91', '');
      expect([p.launch, of(p, '90').reasons.some((x) => x.includes('"Ships at (row):" line')), told(p)]).toEqual([[], true, expect.stringContaining('nothing certain says')]);
    }
    const pathless = project(3, [harm(1)], { goLives: {}, project: { name: 'Small', description: small(3, LIVE).replace(/Done means.*/, ''), url: URL } });
    expect([of(pathless, '90').reasons.length > 0, told(pathless)]).toEqual([true, expect.stringContaining('nothing certain says')]);
  });
  it('a find in a ship row beside the go-live holds it', () => {
    const beside = '| 91 | CUL-5001 | The device pass: the warning shows again | PR-01, PR-02, PR-03 | A |';
    for (const p of [run(`${LIVE}\n${beside}`, ', 90, 91', '', { goLives: { small: 'CUL-900' } }), run(`${LIVE}\n${beside}`, ', 90, 91', 'Ships at (rows): 90, 91')]) {
      expect(p.wave!.named).toEqual([expect.objectContaining({ id: 'CUL-5001', holds: true })]);
      expect(of(p, '90').reasons).toContain('the wave: CUL-5001 not done');
    }
    // One the go-live itself waits for holds nothing more: it comes first anyway.
    const before = run(`| 90 | CUL-900 | Go live | PR-91 | release |\n${beside}`, ', 90, 91', '', { goLives: { small: 'CUL-900' } });
    expect(before.wave!.named).toEqual([expect.objectContaining({ holds: false })]);
  });
  it('a line that leaves out a row that says "go live" is put right, not followed past it', () => {
    const p = run(`${LIVE}\n| 91 | CUL-901 | Delete the links flag | PR-90 | ops |`, ', 90, 91', 'Ships at (row): 91');
    expect([p.core.ship, p.core.rows, of(p, '90').reasons, told(p)]).toEqual([['90', '91'], ['01', '02', '03'], ['the wave: CUL-5001 not done'], expect.stringContaining('leaves out PR-90')]);
    // What the go-live waits for is core, whatever the row the line names waits for.
    const partial = run('| 90 | CUL-900 | Go live | PR-01, PR-02, PR-03 | release |\n| 91 | CUL-901 | The device pass | PR-01 | A |', ', 90, 91', 'Ships at (row): 91');
    expect([partial.core.rows, partial.core.later]).toEqual([['01', '02', '03'], []]);
  });
  const pr = (n: number, title: string, headRef: string, mergedAt: string) => ({ number: n, title, state: 'merged' as const, headRef, createdAt: AT, mergedAt });
  const CORED = ['01', '02', '03'].map((r, k) => pr(800 + k, `Small PR-${r}: it`, `claude/small-pr${r}-1`, AT));
  const back = { rollbacks: [{ pr: 850, at: at('22') }], launches: [launched('CUL-5001')] };
  it('a rolled back fix is known by its launch too, and one nobody can place holds the go-live', () => {
    const p = project(3, [harm(1, { open: false })], { ...back, prs: [...CORED, pr(850, 'Small: the warning shows again', 'claude/small-adhoc-s1', at('20'))] });
    expect([p.wave!.named.map((x) => x.id), of(p, '90').reasons]).toEqual([['CUL-5001'], ['the wave: CUL-5001 not done']]);
    const lost = project(3, [harm(1, { open: false })], { ...back, prs: [...CORED, pr(850, 'Small: the warning shows again', 'claude/small-adhoc-s2', at('20'))] });
    expect([of(lost, '90').reasons, told(lost)]).toEqual([['the wave: #850 was rolled back, and what it fixed is not known'], expect.stringContaining('#850 was rolled back and names no issue')]);
  });
  it('the PM can leave out a fix that was rolled back, after it was', () => {
    const p = (skippedAt: string) => project(3, [harm(1, { open: false, skipped: true, skippedAt })], { ...back, prs: [...CORED, pr(850, 'Small: it (CUL-5001)', 'claude/small-adhoc-s1', at('20'))] });
    expect(of(p(at('21')), '90').reasons).toEqual(['the wave: CUL-5001 not done']);
    expect(of(p(at('23')), '90').reasons).toEqual([]);
  });
});

describe('what the core is', () => {
  const HEAD = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n';
  const core = (rows: string, means: string, more = '') => {
    const page: Page = parsePage(`${HEAD}${rows}\n\nDone means (rows): ${means}\n${more}`);
    const { sure: _sure, ...rest } = coreOf(page, (r) => waitsFor(page, r, {}).rows);
    return rest;
  };
  const RECORD = '| 01 | CUL-1 | The page | — | page |\n| 13 | CUL-2 | Your check on the phone, then the page replaces both old screens | PR-01 | release |\n| 16 | CUL-3 | The AI trial | — | page |\n| 19 | CUL-4 | Look back | PR-13 | decision |';
  it('read from titles, every other row is core, so a guess never opens the wave early', () => {
    expect(core(RECORD, '01, 13, 16')).toEqual({ rows: ['01', '16'], ship: ['13'], later: [], from: 'titles' });
    // A ship word on a row other work waits for is a step on the way.
    expect(core(RECORD, '01, 13, 16, 19')).toEqual({ rows: ['01', '13', '16', '19'], ship: [], later: [] }); // and dispatch is told to write the line
  });
  it('from the page’s own line, it is what that row waits for', () => {
    const c = core(RECORD, '01, 13, 16, 19', 'Ships at (row): 13');
    expect(c).toEqual({ rows: ['01'], ship: ['13', '19'], later: ['16'], from: 'page' });
    expect(core(RECORD, '01, 13, 16, 19', '**Ships at (row):** PR-13')).toEqual(c);
  });
  it('a line that names a row nothing comes before leaves every other row core', () => {
    expect(core(RECORD, '01, 13, 16', 'Ships at (row): 01')).toEqual({ rows: ['16'], ship: ['01', '13'], later: [], from: 'page' });
    expect(parsePage(`${HEAD}${RECORD}\n\nShips at (row): when it is ready`).shipsAtUnread).toBe('when it is ready');
  });
  it('a page with no path has no core, and says so', () => {
    const p = project(3, [find(1)], { project: { name: 'Small', description: small(3).replace(/Done means.*/, ''), url: URL } });
    expect(waveLines(p.wave as Wave, 'Small', { start: [] }).join('\n')).toContain('no Done means (rows): line');
  });
});

it('the offer says what the go covers after the core, and how many', () => {
  const p = links('2026-12-16T14:50:00Z', { go: undefined, prs: [], claims: [], launches: [], sessions: {} });
  const text = offerBlock(kickoff(p, { name: 'Links', alias: 'Links', url: URL }).offer).join('\n');
  expect(text).toContain('then fixes up to 10 of the things an owner would run into, with no word from you. Past 10 it asks you once.');
});
