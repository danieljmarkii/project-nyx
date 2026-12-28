// The sort (CUL-1872): retro 4's nine adversarial cases (appendix: pass 1's three, pass 2's
// Q1 to Q6), the three worst breaks of pass 2 named on CUL-1872 by PR-B's session, the
// CUL-1438 and CUL-1741 shapes, and the population, order and door-3 rules. Each case
// drives the real planner over a page shaped like Engines v3's, never a re-derivation.

import { APP_CONFIG, NOW, PAGE, PM_UUID, UNTAGGED, finding, input, tagged } from './fixtures/sort-retro4.ts';
import { parsePage } from './page.ts';
import { planDispatch, type PlanInput } from './plan.ts';
import { scopeFromIssues, scopeFromPlan, scopeLine } from './progress.ts';
import { allowlistKeysFromCode } from './codeFacts.ts';
import { directionOf, inPopulation, keyDark, liveReasons, stopgapOf, type Candidate } from './sort.ts';

// An open PR adding migration 104: the one shape a named migration can be dark in.
const OPEN_104 = { number: 950, title: 'Engines v3 PR-27g: stale path', state: 'open' as const, headRef: 'claude/engines-v3-pr27g-1', createdAt: NOW, files: ['supabase/migrations/104_not_yet.sql'] };

const run = (findings: Candidate[], over: Partial<PlanInput> = {}) => planDispatch(input({ findings, ...over })).sort!;
const door = (findings: Candidate[], id: string, over: Partial<PlanInput> = {}) => run(findings, over).sorted.find((s) => s.id === id)?.door;

describe('retro 4 pass 1', () => {
  it('P1.1 the LOUD/QUIET inversion: a QUIET finding is harm and never parks; a LOUD one parks and never gates', () => {
    const quiet = finding('CUL-1801', { description: tagged('QUIET') });
    const loud = finding('CUL-1802', { description: tagged('LOUD') });
    const r = run([quiet, loud]);
    expect(r.sorted.find((s) => s.id === 'CUL-1801')).toMatchObject({ harm: true });
    expect(['1', '2']).toContain(String(r.sorted.find((s) => s.id === 'CUL-1801')!.door));
    expect(r.sorted.find((s) => s.id === 'CUL-1802')).toMatchObject({ harm: false, door: 4, park: 'err loud' });
    // A gate label is harm whatever the tag: a LOUD-tagged Gate: clinical finding never parks.
    expect(door([finding('CUL-1841', { description: tagged('LOUD'), labels: ['Gate: clinical'], keys: [] })], 'CUL-1841')).toBe(1);
    expect(door([finding('CUL-1842', { description: tagged('neither'), labels: ['Live harm'], keys: [] })], 'CUL-1842')).toBe(1);
  });

  it('P1.2 a live trigger behind a dark feature is live: an applied migration is live whatever key it sits behind', () => {
    // engines_v3_en9 is dark, and the finding blocks its go-live; the trigger it names is applied.
    const f = finding('CUL-1803', { blocks: ['CUL-1500'], migrations: ['101_engines_v3_en3_seed'] });
    expect(door([f], 'CUL-1803')).toBe(1);
    // A migration only on main (depended on) is live too; one only in an open PR is not.
    expect(door([finding('CUL-1804', { blocks: ['CUL-1500'], migrations: ['101_engines_v3_en3_seed'] })], 'CUL-1804', { appliedMigrations: [] })).toBe(1);
    expect(door([finding('CUL-1805', { blocks: ['CUL-1500'], migrations: ['104_not_yet'] })], 'CUL-1805', { prs: [OPEN_104] })).toBe(2);
    // Applied in production but not on main (applied from a branch): live.
    expect(door([finding('CUL-1843', { blocks: ['CUL-1500'], migrations: ['103_hotfix_trigger'] })], 'CUL-1843', { appliedMigrations: ['hotfix_trigger'] })).toBe(1);
    // With the applied list unread, even that one cannot be proven unapplied.
    expect(door([finding('CUL-1839', { blocks: ['CUL-1500'], migrations: ['104_not_yet'] })], 'CUL-1839', { appliedMigrations: undefined, prs: [OPEN_104] })).toBe(1);
    // A live surface the dispatcher names (a deployed function) is live whatever the keys say.
    expect(door([finding('CUL-1840', { blocks: ['CUL-1500'], liveSurfaces: ['generate-signal (deployed)'] })], 'CUL-1840')).toBe(1);
  });

  it('P1.3 a loud-only finding never holds a go-live: it parks, and its blocks relation is offered for unlink', () => {
    const f = finding('CUL-1806', { description: tagged('LOUD'), blocks: ['CUL-1500'] });
    const r = run([f]);
    expect(r.sorted.find((s) => s.id === 'CUL-1806')).toMatchObject({ door: 4, unlink: ['CUL-1500'] });
    expect(r.digest).not.toContain('gate on');
  });
});

describe('retro 4 pass 2', () => {
  it('Q1 dark is never decided from git: an unread production config, or a key missing from it, is live', () => {
    // main's seed migration says en9 ships dark; production was not read.
    const f = () => finding('CUL-1807', { blocks: ['CUL-1500'] });
    expect(door([f()], 'CUL-1807', { appConfig: null })).toBe(1);
    expect(door([f()], 'CUL-1807', { appConfig: undefined })).toBe(1);
    expect(door([f()], 'CUL-1807', { appConfig: { engines_v3_en10: false } })).toBe(1);
    expect(run([f()], { appConfig: null }).sorted[0].why).toContain('the production app_config read failed or was not taken');
    expect(run([f()], { appConfig: { engines_v3_en10: false } }).sorted[0].why).toContain('engines_v3_en9 is missing from production app_config');
    // A key with no go-live issue cannot be gated: live until one exists.
    expect(door([finding('CUL-1838', { keys: ['engines_v3_en9'], blocks: ['CUL-1500'] })], 'CUL-1838', { goLives: {} })).toBe(1);
  });

  it('Q2 a live finding outside the project, with no row, is offered as a --row launch', () => {
    const f = finding('CUL-1808', { inProject: false, project: 'Out of beta', createdAt: '2026-09-20T12:00:00Z', labels: ['Live harm'], relatedTo: [], keys: [] });
    const r = run([f]);
    expect(r.liveFixes).toEqual([expect.objectContaining({ id: 'CUL-1808', project: 'Out of beta', claimed: false })]);
  });

  it('Q3 a leak has a louder fix: its stopgap switches the leaking path off; a quiet one forces the louder output on', () => {
    const r = run([finding('CUL-1809', { harm: 'exposure', keys: [] }), finding('CUL-1810', { keys: [] })]);
    expect(r.liveFixes.find((l) => l.id === 'CUL-1809')!.stopgap).toContain('switch the leaking path off');
    expect(r.liveFixes.find((l) => l.id === 'CUL-1810')!.stopgap).toContain('force the louder output on');
    expect(stopgapOf('loss')).toContain('leaking path off');
    expect(stopgapOf()).toContain('never remove a warning');
  });

  it('Q4 a class spanning two flags: one live key makes it live; dark on both gates only when it blocks both go-lives', () => {
    expect(door([finding('CUL-1811', { keys: ['engines_v3_en9', 'engines_v3_en3'], blocks: ['CUL-1500', 'CUL-1502'] })], 'CUL-1811')).toBe(1);
    const half = run([finding('CUL-1812', { keys: ['engines_v3_en9', 'engines_v3_en10'], blocks: ['CUL-1500'] })]);
    expect(half.sorted[0]).toMatchObject({ door: 1 });
    expect(half.sorted[0].why).toContain('no blocks relation to go-live CUL-1501');
    const both = run([finding('CUL-1813', { keys: ['engines_v3_en9', 'engines_v3_en10'], blocks: ['CUL-1500', 'CUL-1501'] })]);
    expect(both.sorted[0]).toMatchObject({ door: 2, goLives: ['CUL-1500', 'CUL-1501'] });
  });

  it('Q6 a door-2 gate gets its Gate: label so no prune can close it, and loses Live harm with the read quoted', () => {
    const r = run([
      finding('CUL-1814', { blocks: ['CUL-1500'] }),
      finding('CUL-1815', { blocks: ['CUL-1500'], harm: 'exposure', labels: ['Live harm'] }),
      finding('CUL-1816', { blocks: ['CUL-1500'], labels: ['Gate: clinical'] }),
    ]);
    expect(r.writes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ issue: 'CUL-1814', write: 'add label Gate: clinical' }),
        expect.objectContaining({ issue: 'CUL-1815', write: 'add label Gate: privacy' }),
        expect.objectContaining({ issue: 'CUL-1815', write: 'remove label Live harm', why: expect.stringContaining('engines_v3_en9 {"enabled":false,"allowlist":[]}') }),
      ]),
    );
    expect(r.writes.filter((w) => w.issue === 'CUL-1816')).toEqual([]);
  });

  // Q5 (an alarm that cannot switch off output already on) is in alarms.test.ts.
});

describe('the three worst breaks of pass 2 (CUL-1872, from PR-B)', () => {
  it('1. {enabled:true, allowlist:[]} reads as live', () => {
    expect(keyDark({ enabled: true, allowlist: [] }, true)).toBe(false);
    expect(door([finding('CUL-1817', { keys: ['engines_v3_all'], blocks: ['CUL-1503'] })], 'CUL-1817')).toBe(1);
  });

  it('2. a Waiting on PM issue is still harm-read, and so is one the page names or a Skipped comment covers', () => {
    const r = run([
      finding('CUL-1818', { labels: ['Waiting on PM'], keys: [] }),
      finding('CUL-1777', { keys: [] }), // the page names CUL-1777
      finding('CUL-1819', { skipped: true, keys: [] }),
    ]);
    for (const id of ['CUL-1818', 'CUL-1777', 'CUL-1819']) expect(r.sorted.find((s) => s.id === id)).toMatchObject({ harm: true, door: 1 });
    expect(r.liveFixes.map((l) => l.id).sort()).toEqual(['CUL-1777', 'CUL-1818', 'CUL-1819']);
  });

  it('3. a QUIET finding that blocks an on-path row goes to door 1, not door 3', () => {
    const r = run([finding('CUL-1820', { blocks: ['CUL-1432'], keys: [] })]);
    expect(r.sorted[0].door).toBe(1);
    expect(r.noRow).toEqual([]);
  });
});

describe("CUL-1438's shape: live, clinical, filed before the window in another project", () => {
  // Gate: clinical + Waiting on PM, no Direction line, created 9/30 in Engines v3.1, on the
  // shipped engine (no key). It must reach the dispatcher as a live fix, not wait in a wave.
  const f = finding('CUL-1438', {
    title: 'The Signal can show an improving card when an owner stops logging symptoms but keeps logging meals',
    description: 'TL;DR — plain English: If an owner stops writing down vomits but keeps logging meals, the Signal can read the quiet as fewer episodes.\n\n**Blocks:** —',
    inProject: false,
    project: 'Engines v3.1: what v3.0 left open',
    createdAt: '2026-09-30T13:24:00Z',
    labels: ['Gate: clinical', 'Waiting on PM'],
    relatedTo: ['CUL-1131'],
    keys: [],
    liveSurfaces: ['generate-signal (deployed)'],
  });

  it('is in the population, harm, door 1, offered for --row, and gains Live harm', () => {
    expect(inPopulation(f)).toBe(true);
    const r = run([f]);
    expect(r.sorted[0]).toMatchObject({ harm: true, door: 1 });
    expect(r.liveFixes[0]).toMatchObject({ id: 'CUL-1438', project: 'Engines v3.1: what v3.0 left open' });
    expect(r.writes).toContainEqual(expect.objectContaining({ issue: 'CUL-1438', write: 'add label Live harm' }));
    // Already Waiting on PM: no second label.
    expect(r.writes.filter((w) => w.write === 'add label Waiting on PM')).toEqual([]);
  });
});

describe("CUL-1741's parent-link shape: LOUD-only, a sub-issue of a row's issue", () => {
  // Deleting the row that raised a tier never lowers it: the read stays raised, so it errs
  // loud. Filed as a sub-issue of CUL-1432 (PR-41's issue), which held the go-live.
  const f = finding('CUL-1741', {
    description: tagged('LOUD'),
    createdAt: '2026-10-11T12:46:41Z',
    parentId: 'CUL-1432',
    relatedTo: ['CUL-1516'],
    keys: ['engines_v3_en3'],
  });

  it('parks (err loud), is listed for unlink against its parent, and holds no row', () => {
    const p = planDispatch(input({ findings: [f] }));
    expect(p.sort!.sorted[0]).toMatchObject({ door: 4, park: 'err loud', unlink: ['CUL-1432'] });
    expect(p.sort!.unlink).toEqual([{ id: 'CUL-1741', targets: ['CUL-1432'] }]);
    expect(p.sort!.noRow).toEqual([]);
    // The go-live waits for the core like any other, and for nothing the parked finding does.
    expect(p.verdicts.find((v) => v.row === '41')!.reasons).toEqual(['the core: PR-23, PR-27e, PR-27f, PR-27g not merged']);
  });

  it('untagged, the same text is QUIET (no tag counts as QUIET) unless a quoted reading says otherwise', () => {
    expect(door([{ ...f, description: UNTAGGED }], 'CUL-1741')).toBe(1);
    expect(door([{ ...f, description: UNTAGGED, reading: { kind: 'loud', quote: 'the read stays at its raised level' } }], 'CUL-1741')).toBe(4);
    // An empty quote is no reading.
    expect(door([{ ...f, description: UNTAGGED, reading: { kind: 'loud', quote: ' ' } }], 'CUL-1741')).toBe(1);
    // An explicit QUIET tag is never read away.
    expect(door([{ ...f, description: tagged('QUIET'), reading: { kind: 'loud', quote: 'stays raised' } }], 'CUL-1741')).toBe(1);
  });
});

describe('population (step 1)', () => {
  const base = { open: true, labels: [] as string[], relatedTo: [] as string[] };
  it("the project's issues since 10-03, never before", () => {
    expect(inPopulation(finding('CUL-1', { ...base, createdAt: '2026-10-03T00:00:00Z' }))).toBe(true);
    expect(inPopulation(finding('CUL-2', { ...base, createdAt: '2026-10-02T23:59:59Z' }))).toBe(false);
  });
  it('team-wide Live harm and Gate: issues at any date', () => {
    expect(inPopulation(finding('CUL-3', { ...base, inProject: false, createdAt: '2026-01-01T00:00:00Z', labels: ['Gate: privacy'] }))).toBe(true);
    expect(inPopulation(finding('CUL-4', { ...base, inProject: false, createdAt: '2026-01-01T00:00:00Z', labels: ['Live harm'] }))).toBe(true);
  });
  it('team-wide since 10-11 with a Direction: line or a relatedTo; not before, and not with neither one', () => {
    expect(inPopulation(finding('CUL-5', { ...base, inProject: false, createdAt: '2026-10-11T00:00:00Z' }))).toBe(true);
    expect(inPopulation(finding('CUL-6', { ...base, inProject: false, createdAt: '2026-10-11T00:00:00Z', description: UNTAGGED, relatedTo: ['CUL-9'] }))).toBe(true);
    expect(inPopulation(finding('CUL-7', { ...base, inProject: false, createdAt: '2026-10-10T23:00:00Z' }))).toBe(false);
    expect(inPopulation(finding('CUL-8', { ...base, inProject: false, description: UNTAGGED }))).toBe(false);
  });
  it('a closed issue is never read', () => {
    expect(inPopulation(finding('CUL-10', { open: false, labels: ['Live harm'] }))).toBe(false);
  });
});

describe('the tag and the dark read', () => {
  it('reads Direction: in any of the shapes a filer writes, and a malformed value as no tag', () => {
    expect(directionOf('x\n**Direction:** QUIET\n')).toBe('QUIET');
    expect(directionOf('Direction: LOUD')).toBe('LOUD');
    expect(directionOf('Direction: neither')).toBe('neither');
    expect(directionOf('Direction: perhaps')).toBeUndefined();
    expect(directionOf('Directions to repro: LOUD bang')).toBeUndefined();
    expect(directionOf('Direction of travel: LOUD')).toBeUndefined();
  });
  it('dark is only false, or enabled:false with a present, empty allowlist', () => {
    expect(keyDark(false)).toBe(true);
    expect(keyDark({ enabled: false, allowlist: [] }, true)).toBe(true);
    for (const v of [true, { enabled: false }, { enabled: false, allowlist: [PM_UUID] }, { enabled: 'false', allowlist: [] }, { enabled: false, allowlist: [null] }, null, 'false', 0, []])
      expect(keyDark(v, true)).toBe(false);
  });
  it('no key named is live', () => {
    const ctx = { appConfig: APP_CONFIG, appliedMigrations: [], mainMigrations: [], allowlistKeys: ['engines_v3_en9'] };
    expect(liveReasons({ keys: [], arm: 'on' }, ctx)).toContain('no app_config key identified');
    expect(liveReasons({ keys: ['engines_v3_en9'], arm: 'on' }, ctx)).toEqual([]);
  });
  it('an allowlist addition promotes a door-2 gate to a door-1 fix', () => {
    const f = finding('CUL-1821', { blocks: ['CUL-1500'], labels: ['Gate: clinical'] });
    expect(door([f], 'CUL-1821')).toBe(2);
    const added = { ...APP_CONFIG, engines_v3_en9: { enabled: false, allowlist: [PM_UUID] } };
    const r = run([f], { appConfig: added });
    expect(r.sorted[0].door).toBe(1);
    expect(r.writes).toContainEqual(expect.objectContaining({ issue: 'CUL-1821', write: 'add label Live harm' }));
  });
  it('a go-live that closed makes a dark gate a live fix', () => {
    const p = input();
    p.issues['CUL-1500'] = { id: 'CUL-1500', state: 'Done' };
    expect(planDispatch({ ...p, findings: [finding('CUL-1822', { blocks: ['CUL-1500'] })] }).sort!.sorted[0].door).toBe(1);
  });
  it('a door-1 fix unclaimed 24 hours after it was filed gets Waiting on PM; a claimed one does not', () => {
    const old = finding('CUL-1823', { keys: [], createdAt: '2026-10-10T21:00:00Z' });
    expect(run([old]).writes).toContainEqual(expect.objectContaining({ issue: 'CUL-1823', write: 'add label Waiting on PM' }));
    const claimed = run([old], { claims: [{ issue: 'CUL-1823', branch: 'claude/x', at: '2026-10-11T21:00:00Z' }] });
    expect(claimed.writes.filter((w) => w.write === 'add label Waiting on PM')).toEqual([]);
    expect(run([finding('CUL-1824', { keys: [], createdAt: '2026-10-11T00:00:00Z' })]).writes.filter((w) => w.write === 'add label Waiting on PM')).toEqual([]);
  });
});

describe('door 3 (only neither, only an unmerged on-path row)', () => {
  it('a neither finding blocking an on-path row is a proposed row, numbered off its source', () => {
    const f = finding('CUL-1825', { description: tagged('neither'), parentId: 'CUL-1432', blocks: ['CUL-1300'] });
    const r = run([f]);
    expect(r.sorted[0]).toMatchObject({ door: 3, blocksRow: '23' });
    expect(r.noRow).toEqual([expect.objectContaining({ id: 'CUL-1825', pr: '41a', after: 'PR-41', blocks: '23', outside: false })]);
  });
  it('a neither finding blocking an off-path or a merged row parks', () => {
    expect(door([finding('CUL-1826', { description: tagged('neither'), blocks: ['CUL-1400'] })], 'CUL-1826')).toBe(4);
    const merged = input({ prs: [{ number: 900, title: 'Engines v3 PR-41: go-live', state: 'merged', headRef: 'claude/engines-v3-pr41-1', createdAt: NOW, mergedAt: NOW }] });
    expect(planDispatch({ ...merged, findings: [finding('CUL-1827', { description: tagged('neither'), blocks: ['CUL-1432'] })] }).sort!.sorted[0].door).toBe(4);
  });
  it('a LOUD finding blocking an on-path row parks: only neither reaches door 3', () => {
    expect(door([finding('CUL-1828', { description: tagged('LOUD'), blocks: ['CUL-1432'] })], 'CUL-1828')).toBe(4);
  });
  it('covered, skipped or Waiting on PM suppresses only the offer', () => {
    const r = run([
      finding('CUL-1777', { description: tagged('neither'), blocks: ['CUL-1300'] }),
      finding('CUL-1829', { description: tagged('neither'), blocks: ['CUL-1300'], labels: ['Waiting on PM'] }),
    ]);
    expect(r.sorted.map((s) => s.door)).toEqual(['covered', 'covered']);
    expect(r.noRow).toEqual([]);
  });
  it('asked-for work in the project that blocks an on-path row is offered too; other asked-for work is not', () => {
    const asked = (id: string, blocks: string[]) => finding(id, { description: UNTAGGED, relatedTo: [], blocks });
    const r = run([asked('CUL-1830', ['CUL-1300']), asked('CUL-1831', [])]);
    expect(r.sorted).toEqual([expect.objectContaining({ id: 'CUL-1830', finding: false, door: 3 }), expect.objectContaining({ id: 'CUL-1831', finding: false, door: 'asked' })]);
    expect(r.noRow.map((n) => n.id)).toEqual(['CUL-1830']);
  });
});

describe("on for the PM's own account alone (CUL-3386, R8)", () => {
  const f = (over: Partial<Candidate> = {}) => finding('CUL-1870', { keys: ['engines_v3_en3'], blocks: ['CUL-1502'], ...over });
  const at = (over: Partial<PlanInput>, c = f()) => door([c], 'CUL-1870', over);
  it('is proven dark once production shows that account and no other, and it holds its go-live', () => {
    expect(at({ ownAccounts: [PM_UUID] })).toBe(2);
    expect(at({ ownAccounts: [PM_UUID.toUpperCase()] })).toBe(2);
    expect(at({ ownAccounts: [PM_UUID] }, f({ blocks: [] }))).toBe(1);
  });
  it('is live where the account was not read, is somebody else, or is not alone', () => {
    const key = (v: unknown) => ({ ownAccounts: [PM_UUID], appConfig: { ...APP_CONFIG, engines_v3_en3: v } });
    expect(at({})).toBe(1);
    expect(at({ ownAccounts: ['someone-else'] })).toBe(1);
    expect(at({ ownAccounts: PM_UUID as unknown as string[] })).toBe(1);
    expect(at(key({ enabled: false, allowlist: [PM_UUID, 'a-tester'] }))).toBe(1);
    expect(at(key({ enabled: true, allowlist: [PM_UUID] }))).toBe(1);
    expect(at({ ...key({ enabled: false, allowlist: [PM_UUID] }), allowlistKeys: [] })).toBe(1);
  });
  it('and a trigger, a deployed function or the off arm behind it is live all the same', () => {
    expect(at({ ownAccounts: [PM_UUID] }, f({ migrations: ['101_engines_v3_en3_seed'] }))).toBe(1);
    expect(at({ ownAccounts: [PM_UUID] }, f({ liveSurfaces: ['generate-signal'] }))).toBe(1);
    expect(at({ ownAccounts: [PM_UUID] }, f({ arm: 'both' }))).toBe(1);
  });
  it("another project's find stays live: the ruling is about this project's core", () => {
    expect(at({ ownAccounts: [PM_UUID] }, f({ inProject: false }))).toBe(1);
  });
});

describe('Before we ship: the finds a project does before it ships (CUL-3355)', () => {
  const ship = (id: string, over: Partial<Candidate> = {}) => finding(id, { description: tagged('neither'), blocks: [], milestone: 'Before we ship', ...over });
  it('waits for the core, whatever its tag, and is offered as no row (CUL-3386)', () => {
    const r = run([ship('CUL-1850'), ship('CUL-1851', { description: tagged('LOUD') }), ship('CUL-1852', { description: UNTAGGED, relatedTo: [] })]);
    // Untagged it is QUIET there as anywhere, so with no reading it is harm, which waits for nothing.
    expect(r.sorted.map((s) => s.door)).toEqual(['wave', 'wave', 1]);
    expect(r.noRow).toEqual([]);
    expect(r.digest).toContain('2 for the wave');
    expect(door([ship('CUL-1853', { description: UNTAGGED, relatedTo: [], reading: { kind: 'other', quote: 'a finding with no tag' } })], 'CUL-1853')).toBe('wave');
  });
  it('one that reaches an owner today goes ahead of the core, with what says so', () => {
    const reach = (over: Partial<Candidate>) => run([ship('CUL-1856', over)]).noRow.map((n) => n.blocks);
    expect(reach({ liveSurfaces: ['the vet report (deployed)'] })).toEqual(['27g']);
    expect(reach({ arm: 'off' })).toEqual(['27g']);
    expect(reach({ keys: ['engines_v3_all'] })).toEqual(['27g']);
    expect(reach({ labels: ['Regression'] })).toEqual(['27g']);
    expect(reach({ description: `${tagged('neither')}\nOrigin: PR-01, a regression` })).toEqual(['27g']);
    expect(reach({ description: `${tagged('neither')}\nOrigin: diff. Not a regression` })).toEqual([]);
    // Dark, read as nothing, or on for the PM alone, it waits.
    expect(reach({})).toEqual([]);
    expect(reach({ keys: [], arm: undefined })).toEqual([]);
    expect(planDispatch(input({ findings: [ship('CUL-1857', { keys: ['engines_v3_en3'] })], ownAccounts: [PM_UUID] })).sort!.noRow).toEqual([]);
  });
  it('one that holds only the go-live waits with it; one that holds a core row cannot', () => {
    expect(door([finding('CUL-1858', { description: tagged('neither'), blocks: ['CUL-1432'] })], 'CUL-1858')).toBe('wave');
    expect(door([ship('CUL-1859', { blocks: ['CUL-1300'] })], 'CUL-1859')).toBe(3);
    expect(door([finding('CUL-1860', { description: tagged('neither'), blocks: ['CUL-1432'], inProject: false })], 'CUL-1860')).toBe(3);
  });
  it('never takes harm out of its door, and another project’s is not offered here', () => {
    expect(door([ship('CUL-1853', { description: tagged('QUIET'), keys: [] })], 'CUL-1853')).toBe(1);
    expect(door([ship('CUL-1854', { inProject: false })], 'CUL-1854')).toBe(4);
  });
  it('the same find in Found along the way still parks', () => expect(door([ship('CUL-1855', { milestone: 'Found along the way' })], 'CUL-1855')).toBe(4));
});

describe('the digest line', () => {
  it('counts only what was filed since the last run, by door', () => {
    const r = run(
      [
        finding('CUL-1832', { keys: [], title: 'main red' }),
        finding('CUL-1833', { description: tagged('neither'), blocks: ['CUL-1300'] }),
        finding('CUL-1834', { blocks: ['CUL-1500'] }),
        finding('CUL-1835', { description: tagged('LOUD') }),
        finding('CUL-1836', { description: tagged('neither'), kind: 'polish' }),
        finding('CUL-1837', { description: tagged('LOUD'), createdAt: '2026-10-10T00:00:00Z' }),
      ],
      { lastRun: '2026-10-11T00:00:00Z' },
    );
    expect(r.digest).toBe('Found since last run: 5 · 1 live fix (CUL-1832, main red) · 1 blocks PR-23 (proposed below) · 1 gate on CUL-1500 · 2 parked (1 err loud, 1 polish, 0 other)');
  });
});

describe('the page', () => {
  it('reads the Done means line, and a page without one has no path', () => {
    expect(parsePage(input().project.description).doneMeans).toEqual(['23', '27e', '27f', '27g', '41']);
    expect(parsePage('no line here').doneMeans).toBeUndefined();
  });
});

describe('the cost line: Asks you ≈ N (rule 4, from the gate predicate)', () => {
  const asks = (over: Partial<PlanInput> = {}, desc?: string) => {
    const i = input(over);
    if (desc) i.project = { ...i.project, description: desc };
    return planDispatch(i);
  };
  const v = (p: ReturnType<typeof planDispatch>, row: string) => p.verdicts.find((x) => x.row === row)!;

  const goOver = (row: string, what: string) => ({ session: 's', offer: 'o', go: 'g', at: '2026-10-11T20:00:00Z', listedAt: '2026-10-11T19:55:00Z', rows: [{ row, what }] });

  it('a routine on-path row asks only the pick; one the go covers asks nothing', () => {
    expect(v(asks(), '23').asks).toEqual({ n: 1, parts: ['the pick'] });
    expect(v(asks({ go: goOver('23', 'The latch') }), '23').asks).toEqual({ n: 0, parts: [] });
    // The old mark on the page is no go: still a pick.
    const marked = input().project.description.replace('| 23 | CUL-1300', '| 23 auto | CUL-1300');
    expect(v(asks({}, marked), '23').asks.n).toBe(1);
  });

  it('an off-path row is never on a go, so its pick is always typed, and it is never recommended', () => {
    const p = asks({ go: goOver('40', 'Polish pass') });
    expect(v(p, '40')).toMatchObject({ onPath: false, asks: { n: 1, parts: ['the pick'] } });
    expect(p.proposal).toEqual(expect.arrayContaining(['23', '27e', '40']));
    expect(p.recommended).toEqual(expect.arrayContaining(['23', '27e']));
    expect(p.recommended).not.toContain('40');
  });

  it('plan go, apply, merge and a pending ruling each add one', () => {
    const desc = input().project.description.replace(
      '**PR-27e:** the read, per CUL-1611 option A.',
      '**PR-27e:** the read. Migration `supabase/migrations/105_may_wait.sql`; an RLS policy; redeploys the Edge Function `supabase/functions/generate-signal`.',
    );
    const p = input();
    p.project = { ...p.project, description: desc };
    p.issues['CUL-1601'] = { ...p.issues['CUL-1601'], labels: ['Waiting on PM'] };
    expect(v(planDispatch(p), '27e').asks).toEqual({
      n: 5,
      parts: ['the pick', 'its plan, then a go typed in its session (plan-gated: migration)', 'apply <NNN>', 'merge', 'the pending ruling'],
    });
  });

  // CUL-2912 (the PM's ruling (a) on CUL-2887): a migration row asks the pick, its plan go
  // and its apply, however plain its words. Mutation proof: scripts/dispatch/mutants.ts.
  it('a migration row asks the pick, its plan go and its apply', () => {
    const desc = input()
      .project.description.replace('may_wait read', 'food_note read')
      .replace('**PR-27e:** the read, per CUL-1611 option A.', '**PR-27e:** the read. Migration `supabase/migrations/105_add_food_note.sql`, read by `scripts/dispatch/plan.ts`.');
    const p = input();
    p.project = { ...p.project, description: desc };
    const { n, parts } = v(planDispatch(p), '27e').asks;
    expect([n, parts[0], parts[2]]).toEqual([3, 'the pick', 'apply <NNN>']);
    expect(parts[1]).toMatch(/^its plan, then a go typed in its session \(plan-gated: migration\b/);
    expect(v(planDispatch(p), '27e').gate.line).toBe('plan');
  });

  // Adversarial pass 1, B3: a bundle's later issue is read.
  it("a bundle's second issue is read: its clinical label keeps the row", () => {
    const desc = input().project.description.replace('| 27e | CUL-1601 (of CUL-1611)', '| 27e | CUL-1601 + CUL-1604 (of CUL-1611)');
    const p = input();
    p.project = { ...p.project, description: desc };
    p.issues['CUL-1604'] = { ...p.issues['CUL-1601'], id: 'CUL-1604', labels: ['Gate: clinical'] };
    expect(v(planDispatch(p), '27e').gate.keptReasons).toContain('stakes: clinical (label Gate: clinical)');
  });

  // A12, CUL-2995: a clinical row posts its plan and proceeds unless the plan holds a fork.
  it('a clinical row asks no plan go', () => {
    const p = input();
    p.issues['CUL-1601'] = { ...p.issues['CUL-1601'], labels: ['Gate: clinical'] };
    expect(v(planDispatch(p), '27e').asks.parts.some((x) => x.startsWith('its plan, then a go'))).toBe(false);
  });

  it('a page with no Done means line has no path: nothing is recommended', () => {
    const p = asks({}, input().project.description.replace('**Done means (rows):** 23, 27e, 27f, 27g, 41', ''));
    expect(p.proposal.length).toBeGreaterThan(0);
    expect(p.recommended).toEqual([]);
  });
});

describe('the scope line (rule 5)', () => {
  it('planned is the Done means rows, now is every row, added counts rows whose issue was filed this week', () => {
    const i = input();
    i.issues['CUL-1300'] = { ...i.issues['CUL-1300'], createdAt: '2026-09-01T00:00:00Z' };
    i.issues['CUL-1603'] = { ...i.issues['CUL-1603'], createdAt: '2026-10-09T00:00:00Z' };
    i.issues['CUL-1400'] = { ...i.issues['CUL-1400'], createdAt: '2026-10-11T00:00:00Z' };
    const p = planDispatch(i);
    const created = Object.fromEntries(Object.entries(i.issues).map(([k, f]) => [k, f.createdAt]));
    expect(scopeLine(scopeFromPlan(p, created, NOW))).toBe('Scope: 5 planned · 6 now (+2 added this week)');
    expect(scopeLine(scopeFromPlan(p, {}, NOW))).toBe('Scope: 5 planned · 6 now (added this week not read)');
  });
  it('a project with no table says so, and an issue project counts its issues', () => {
    expect(scopeLine(scopeFromIssues([{ id: 'CUL-1', stateType: 'started', createdAt: NOW }, { id: 'CUL-2', stateType: 'canceled', createdAt: NOW }], NOW))).toBe('Scope: no Done means line · 1 now (+1 added this week)');
    expect(scopeLine()).toBe('Scope: not read');
  });
});

describe('adversarial pass 1 (CUL-1872): the breaks, each a named test', () => {
  it('B1 a neither or LOUD finding that can expose, lose or corrupt data is harm, not parked', () => {
    const leak = finding('CUL-1911', { description: tagged('neither'), harm: 'exposure', keys: [], liveSurfaces: ['deployed function ask'] });
    const corrupt = finding('CUL-1912', { description: tagged('LOUD'), harm: 'corruption', keys: [] });
    expect(door([leak], 'CUL-1911')).toBe(1);
    expect(door([corrupt], 'CUL-1912')).toBe(1);
    expect(run([leak]).liveFixes[0].stopgap).toContain('leaking path off');
  });

  it('B2 a kill switch under the object shape is on for everyone: dark only through the allowlist resolver', () => {
    const cfg = { ...APP_CONFIG, ai_vomit_read_enabled: { enabled: false, allowlist: [] } };
    const f = finding('CUL-1913', { keys: ['ai_vomit_read_enabled'], blocks: ['CUL-1504'] });
    const over = { appConfig: cfg, goLives: { ai_vomit_read_enabled: 'CUL-1504' } };
    const p = input(over);
    p.issues['CUL-1504'] = { id: 'CUL-1504', state: 'Todo' };
    const r = planDispatch({ ...p, findings: [f] }).sort!;
    expect(r.sorted[0].door).toBe(1);
    expect(r.sorted[0].why.join(' ')).toContain('not read through the allowlist resolver');
    // The same key set to false is dark.
    const off = planDispatch({ ...p, appConfig: { ...cfg, ai_vomit_read_enabled: false }, findings: [f] }).sort!;
    expect(off.sorted[0].door).toBe(2);
  });

  it('B3 a named trigger or policy, or a migration name that matches no unmerged file, is live', () => {
    for (const m of ['trigger incidents_set_may_wait', 'policy "owners read pets"', '095a_hotfix', 'add-flag'])
      expect(door([finding('CUL-1914', { blocks: ['CUL-1500'], migrations: [m] })], 'CUL-1914', { prs: [OPEN_104] })).toBe(1);
    // `095a_hotfix.sql` against an applied `hotfix`, and `add-flag` against `add_flag`, normalise.
    const r = run([finding('CUL-1915', { blocks: ['CUL-1500'], migrations: ['095a_hotfix.sql', 'add-flag'] })], { appliedMigrations: ['hotfix', 'add_flag'] });
    expect(r.sorted[0].why).toEqual(expect.arrayContaining(['migration 095a_hotfix.sql is applied', 'migration add-flag is applied']));
  });

  it('B4 B5 B6 two Direction lines, a mixed tag or a lowercase QUIET: the worst instance wins', () => {
    expect(directionOf('Direction: LOUD\n\nInstance 2: Direction: QUIET')).toBe('QUIET');
    expect(directionOf('Direction: LOUD/QUIET')).toBe('QUIET');
    expect(directionOf('Direction: LOUD-ish, could be QUIET')).toBe('QUIET');
    expect(directionOf('Direction: quiet')).toBe('QUIET');
    expect(directionOf('Direction: Quiet')).toBe('QUIET');
    expect(directionOf('direction: loud')).toBe('LOUD');
    expect(directionOf('Direction: LOUD\nDirection: neither')).toBe('LOUD');
    // A lowercase QUIET with a reading is still QUIET: a reading never applies to a tag.
    expect(door([finding('CUL-1916', { description: 'x\nDirection: quiet', keys: [], reading: { kind: 'polish', quote: 'a typo' } })], 'CUL-1916')).toBe(1);
  });

  it('B7 a Direction tag as a list item, a heading, a table cell or mid-line makes it a finding', () => {
    for (const d of ['1. Direction: QUIET', '### Direction: QUIET', '| Direction | QUIET |', 'TL;DR: the card can lie. Direction: QUIET'])
      expect(run([finding('CUL-1917', { description: d, relatedTo: [], keys: [] })]).sorted[0]).toMatchObject({ finding: true, door: 1 });
    // Outside the project, since 10-11, with no relatedTo or label: still read.
    expect(inPopulation(finding('CUL-1918', { description: '- Direction: QUIET', inProject: false, relatedTo: [] }))).toBe(true);
  });

  it("B8 code in the flag's off arm, or with its arm unstated, is live whatever the key says", () => {
    expect(door([finding('CUL-1919', { blocks: ['CUL-1500'], arm: 'off' })], 'CUL-1919')).toBe(1);
    expect(door([finding('CUL-1920', { blocks: ['CUL-1500'], arm: 'both' })], 'CUL-1920')).toBe(1);
    expect(door([finding('CUL-1921', { blocks: ['CUL-1500'], arm: undefined })], 'CUL-1921')).toBe(1);
  });

  it('B10 the older Gate: design / device / deploy labels are not harm labels', () => {
    const old = finding('CUL-1922', { description: tagged('neither'), labels: ['Gate: deploy'], relatedTo: [], inProject: false, createdAt: '2026-08-01T00:00:00Z' });
    expect(inPopulation(old)).toBe(false);
    // A door-2 finding carrying only Gate: deploy still gets its Gate: clinical.
    const r = run([finding('CUL-1923', { blocks: ['CUL-1500'], labels: ['Gate: deploy'] })]);
    expect(r.writes).toContainEqual(expect.objectContaining({ issue: 'CUL-1923', write: 'add label Gate: clinical' }));
  });

  it('B11 asksOf counts one apply per migration file the note names', () => {
    const desc = input().project.description.replace(
      '**PR-27e:** the read, per CUL-1611 option A.',
      '**PR-27e:** the read. Migrations `supabase/migrations/105_a.sql` and `supabase/migrations/106_b.sql`.',
    );
    const p = input();
    p.project = { ...p.project, description: desc };
    expect(planDispatch(p).verdicts.find((v) => v.row === '27e')!.asks.parts.filter((x) => x === 'apply <NNN>')).toHaveLength(2);
  });

  it('asksOf counts a merge gate the note states as one typed merge, and none when the gate is the apply', () => {
    const partsWith = (note: string) => {
      const p = input();
      p.project = { ...p.project, description: p.project.description.replace('**PR-27e:** the read, per CUL-1611 option A.', `**PR-27e:** the read. ${note}`) };
      return planDispatch(p).verdicts.find((v) => v.row === '27e')!.asks.parts;
    };
    expect(partsWith('Files: `lib/a.ts`.')).not.toContain('merge');
    expect(partsWith('Files: `lib/a.ts`. Merge gate: the PM approves the wording.').filter((x) => x === 'merge')).toHaveLength(1);
    expect(partsWith('Migration `supabase/migrations/105_a.sql`. Merge gate: the PM types `apply 105`.')).toEqual(expect.arrayContaining(['apply <NNN>']));
    expect(partsWith('Migration `supabase/migrations/105_a.sql`. Merge gate: the PM types `apply 105`.')).not.toContain('merge');
  });

  it('CR-1 a follow-up that is also an issue fact keeps its blocks and relatedTo', () => {
    const fs = ['CUL-1701', 'CUL-1702', 'CUL-1703'].map((id) => finding(id, { description: tagged('LOUD'), relatedTo: ['CUL-1300'] }));
    const p = input({ findings: fs });
    for (const f of fs) p.issues[f.id] = { id: f.id, state: 'Backlog', createdAt: f.createdAt };
    expect(planDispatch(p).alarms).toEqual([expect.objectContaining({ kind: 'follow-up', rootRow: '23', count: 3 })]);
  });
});

describe('adversarial pass 2 (CUL-1872): the QUIET breaks, each a named test', () => {
  it('Q1 an unreadable tag value never hides a later QUIET, in any order or shape', () => {
    expect(directionOf('Direction: TBD\nDirection: QUIET')).toBe('QUIET');
    expect(directionOf('TL;DR … Direction: see the table.\n| Direction | QUIET |')).toBe('QUIET');
    expect(directionOf('| Instance | Direction |\n|---|---|\n| a | QUIET |')).toBe('QUIET');
    expect(directionOf('Direction: LOUD\n\n| Instance | Direction |\n|---|---|\n| a | QUIET |')).toBe('QUIET');
    // A column of values with no QUIET is no tag (QUIET by default), never LOUD.
    expect(directionOf('| Instance | Direction |\n|---|---|\n| a | LOUD |')).toBeUndefined();
    // With a reading, an explicit QUIET still never parks.
    expect(door([finding('CUL-1930', { description: 'Direction: TBD\nDirection: QUIET', keys: [], reading: { kind: 'polish', quote: 'typo only' } })], 'CUL-1930')).toBe(1);
  });

  it('Q2 a Direction tag with no colon is still a tag and still a finding', () => {
    for (const d of ['Direction — QUIET', 'Direction - QUIET', 'Direction = QUIET', '**Direction** QUIET', 'Direction QUIET']) {
      expect(directionOf(d)).toBe('QUIET');
      expect(run([finding('CUL-1931', { description: d, relatedTo: [], keys: [] })]).sorted[0]).toMatchObject({ finding: true, door: 1 });
      expect(inPopulation(finding('CUL-1932', { description: d, inProject: false, relatedTo: [] }))).toBe(true);
    }
    expect(directionOf('Direction — LOUD')).toBe('LOUD');
  });

  it('Q6 a word built on quiet anywhere in a tagged issue makes it QUIET', () => {
    expect(directionOf('Direction: LOUD, quieter for cats')).toBe('QUIET');
    expect(directionOf('Direction: LOUD; it QUIETs the cat card')).toBe('QUIET');
    expect(directionOf('Direction: LOUD\n\nThe body says the card goes quiet.')).toBe('QUIET');
  });

  it('labels compare case- and space-insensitively', () => {
    for (const l of ['gate: clinical', 'Gate:clinical', 'live harm'])
      expect(door([finding('CUL-1933', { description: tagged('LOUD'), labels: [l], keys: [] })], 'CUL-1933')).toBe(1);
  });

  it('a migration on main and an off-arm finding say why they are live', () => {
    const main = run([finding('CUL-1934', { blocks: ['CUL-1500'], migrations: ['101_engines_v3_en3_seed'] })], { appliedMigrations: [] });
    expect(main.sorted[0].why).toContain('migration 101_engines_v3_en3_seed is on main');
    const off = run([finding('CUL-1935', { blocks: ['CUL-1500'], arm: 'off' })]);
    expect(off.sorted[0].why).toContain("the code is in the flag's off arm, which every account not on an allowlist runs");
  });

  it("a migration only in a CLOSED PR is not shown unapplied: only an open PR's can be", () => {
    const closed = { ...OPEN_104, state: 'closed' as const };
    expect(door([finding('CUL-1936', { blocks: ['CUL-1500'], migrations: ['104_not_yet'] })], 'CUL-1936', { prs: [closed] })).toBe(1);
  });
});

describe('Q5: the allowlist-read keys come from the code', () => {
  it('reads ALLOWLIST_FLAG_KEYS and ENGINE_KEYS, and a kill switch is in neither', () => {
    const keys = allowlistKeysFromCode()!;
    expect(keys).toEqual(expect.arrayContaining(['ask_enabled', 'ask_general_enabled', 'engines_v3_en3', 'engines_v3_en9', 'engines_v3_en0']));
    expect(keys).not.toContain('ai_vomit_read_enabled');
    expect(keys).not.toContain('widget_enabled'); // graduated at 1.2.0 (CUL-1842)
  });
});

// The ship bar (PM ruling 2026-10-22, CUL-2123; AND since A13, CUL-2996): the likelihood
// gate sits AHEAD of the Live harm door, parks only an explicit rare trigger (a leak or a
// loss included), keeps a parked finding's gate label and go-live, and never decides who rules.
describe('the likelihood gate (CUL-2123)', () => {
  const rare = (cause = 'two phones', extra = '') => `TL;DR — plain English: a finding.\n\nDirection: QUIET\nTrigger: rare (${cause})${extra}\n\n---\n\nBody.`;
  // The gate runs only on a page that states its Ship bar (the ruling's "before a project ships").
  const SHIPPING = { name: 'Engines v3: the record that reads itself', description: `${PAGE}\n\n**Ship bar:** every Done means row merged, no gate-passing harm open` };
  const run = (findings: Candidate[], over: Partial<PlanInput> = {}) => planDispatch(input({ findings, project: SHIPPING, ...over })).sort!;
  const door = (findings: Candidate[], id: string, over: Partial<PlanInput> = {}) => run(findings, over).sorted.find((s) => s.id === id)?.door;

  it('a QUIET finding whose trigger is rare parks as rare, Direction kept, never Live harm', () => {
    for (const cause of ['two phones', 'timing', 'storage failure', 'clock skew']) {
      const r = run([finding('CUL-2901', { description: rare(cause), keys: [] })]);
      expect(r.sorted[0]).toMatchObject({ door: 4, park: 'rare', direction: 'QUIET', harm: true });
      expect(r.writes.filter((w) => w.issue === 'CUL-2901')).toEqual([]);
      expect(r.liveFixes).toEqual([]);
    }
  });

  it('a labelled Live harm finding that fails the gate gets its label removed, with the trigger quoted', () => {
    const r = run([finding('CUL-2902', { description: rare('clock skew'), labels: ['Live harm'], keys: [] })]);
    expect(r.sorted[0].door).toBe(4);
    expect(r.writes).toEqual([expect.objectContaining({ issue: 'CUL-2902', write: 'remove label Live harm', why: expect.stringContaining('rare (clock skew)') })]);
  });

  it('a Gate: clinical finding the gate parks keeps its gate label: no write adds or removes it', () => {
    const r = run([finding('CUL-2903', { description: rare('timing'), labels: ['Gate: clinical'], keys: [] })]);
    expect(r.sorted[0].door).toBe(4);
    expect(r.writes.some((w) => /Gate:/.test(w.write))).toBe(false);
  });

  it('A13 reads AND: a rare leak or loss parks like any rare finding (exposure, loss, Gate: privacy)', () => {
    expect(door([finding('CUL-2904', { description: rare(), harm: 'exposure', keys: [] })], 'CUL-2904')).toBe(4);
    expect(door([finding('CUL-2905', { description: rare(), harm: 'loss', keys: [] })], 'CUL-2905')).toBe(4);
    expect(door([finding('CUL-2906', { description: rare(), labels: ['Gate: privacy'], keys: [] })], 'CUL-2906')).toBe(4);
    // Words for a leak or a loss no longer pass on their own.
    for (const extra of ['\nThe meal log is lost for good.', '\nThe other phone deletes the meal.', '\nIt leaks the dose to the share link.'])
      expect(door([finding('CUL-2916', { description: rare('two phones', extra), keys: [] })], 'CUL-2916')).toBe(4);
  });

  // Built from CUL-2980: phone B sets a recheck date, phone A has not synced, the owner
  // clears it on A, and A's clear wipes B's date. Two phones; it overwrites a field. Filed
  // Live harm under the 10-22 OR ("it loses data, so the likelihood gate does not park it").
  const CUL_2980 = [
    'TL;DR — plain English: phone B sets a new recheck date on a visit. Phone A has not synced yet, still shows the old date, and the owner clears it there. A\'s clear wins and the new date is gone on both phones. Nobody is told.',
    'Direction: QUIET',
    'Trigger: rare (two phones)',
    '',
    '---',
    '',
    '**Why:** a deliberate clear made from a stale view overwrites the newer date. Under last write wins the later push wins.',
    '',
    '**What it cannot do:** no Home ask, reminder or warning reads `next_visit_at`. The harm is a lost date on the visit page.',
  ].join('\n');

  it('CUL-2980 (two phones, overwrites a field) parks as rare, keeps Gate: privacy and its go-live, loses Live harm', () => {
    const r = run([finding('CUL-2980', { title: 'Clearing a recheck on a phone that has not caught up wipes a newer recheck date another phone set', description: CUL_2980, harm: 'loss', labels: ['Live harm', 'Gate: privacy', 'Area: Offline sync'], blocks: ['CUL-1500', 'CUL-1432'], parentId: 'CUL-1300' })]);
    expect(r.sorted[0]).toMatchObject({ door: 4, park: 'rare', direction: 'QUIET', harm: true });
    expect(r.writes).toEqual([expect.objectContaining({ issue: 'CUL-2980', write: 'remove label Live harm' })]);
    expect(r.writes.some((w) => /Gate:/.test(w.write))).toBe(false);
    // The go-live (CUL-1500, engines_v3_en9's) is never offered for unlink; the row link and parent are.
    expect(r.unlink).toEqual([{ id: 'CUL-2980', targets: ['CUL-1300', 'CUL-1432'] }]);
    expect(r.liveFixes).toEqual([]);
  });

  // Built from CUL-2965: the visit page's own eating row never asks for the call, so a cat
  // past a full day without a good meal gets "call your vet today" on Home but not there.
  // One owner, one phone, a normal week; it drops a warning. Live on main.
  const CUL_2965 = [
    '**TL;DR — plain English:** Before a visit, the page lists what is worth raising. The device eating row never says what to do, so a cat that has gone a full day without eating most of a meal gets the "call your vet today" ask on Home but not on the visit page.',
    'Direction: QUIET',
    'Trigger: normal (one owner, one phone, any day a cat stops eating)',
    '',
    '---',
    '',
    '**Why:** `intakeRow` prints the decline headline and nothing else. Origin: main. Live.',
  ].join('\n');

  it('CUL-2965 (one phone, a normal week, drops a warning) passes the gate to Live harm', () => {
    const r = run([finding('CUL-2965', { title: "The visit page's own eating row carries no ask", description: CUL_2965, harm: 'quiet', keys: [], liveSurfaces: ['lib/getReady.ts on main, unflagged'] })]);
    expect(r.sorted[0]).toMatchObject({ door: 1, harm: true });
    expect(r.sorted[0].park).toBeUndefined();
    expect(r.writes.map((w) => w.write)).toEqual(['add label Live harm']);
    expect(r.liveFixes.map((l) => l.id)).toEqual(['CUL-2965']);
  });

  it('adversarial pass on A13: a rare park must hold every go-live its keys sit behind, or it does not park', () => {
    // A dark privacy loss with no blocks to its go-live (CUL-1500): parking would free the go-live.
    const a = run([finding('CUL-2920', { description: rare('two phones'), harm: 'loss', labels: ['Gate: privacy'] })]);
    expect(a.sorted[0].door).toBe(1);
    expect(a.sorted[0].why.join('; ')).toContain('no blocks relation to go-live CUL-1500');
    // A key with no go-live issue, or a go-live that is closed, cannot be held either.
    expect(door([finding('CUL-2921', { description: rare('timing'), keys: ['engines_v3_new'], harm: 'quiet' })], 'CUL-2921')).toBe(1);
    expect(door([finding('CUL-2922', { description: rare('timing'), blocks: ['CUL-1500'] })], 'CUL-2922', { issues: { ...input().issues, 'CUL-1500': { id: 'CUL-1500', state: 'Done' } } })).toBe(1);
  });

  it('adversarial pass on A13: a parked rare finding behind a key with no Gate: label gains one, privacy for a loss', () => {
    const loss = run([finding('CUL-2923', { description: rare('two phones'), harm: 'loss', blocks: ['CUL-1500'] })]);
    expect(loss.sorted[0].door).toBe(4);
    expect(loss.writes).toEqual([expect.objectContaining({ issue: 'CUL-2923', write: 'add label Gate: privacy' })]);
    const quiet = run([finding('CUL-2924', { description: rare('timing'), blocks: ['CUL-1500'] })]);
    expect(quiet.writes).toEqual([expect.objectContaining({ issue: 'CUL-2924', write: 'add label Gate: clinical' })]);
    // No key, but it blocks a go-live: it holds that go-live, so it gains the label too.
    expect(run([finding('CUL-2928', { description: rare('two phones'), harm: 'loss', keys: [], blocks: ['CUL-1500'] })]).writes).toEqual([expect.objectContaining({ issue: 'CUL-2928', write: 'add label Gate: privacy' })]);
    // Live code with no key has no go-live to hold and gains nothing.
    expect(run([finding('CUL-2925', { description: rare('timing'), keys: [] })]).writes).toEqual([]);
  });

  it("a reviewer's Origin: diff reads as a regression and passes, even with a rare trigger", () => {
    expect(door([finding('CUL-2926', { description: rare('two phones', '\n`Direction: QUIET · Origin: diff · Devices: 2`'), harm: 'loss', keys: [] })], 'CUL-2926')).toBe(1);
    for (const o of ['Origin — diff', 'origin=diff', '| Origin | diff |', '**Origin:** `diff`'])
      expect([o, door([finding('CUL-2929', { description: rare('two phones', `\n${o}`), harm: 'loss', keys: [] })], 'CUL-2929')]).toEqual([o, 1]);
    expect(door([finding('CUL-2927', { description: rare('two phones', '\n**Origin:** main'), keys: [] })], 'CUL-2927')).toBe(4);
  });

  // CUL-3001 instance 1: a regression an earlier merged row of this project introduced, filed
  // by a later row whose reviewer read it as on main.
  it('CUL-3001: a regression from an earlier row of the project passes, whatever its words', () => {
    for (const extra of ['\nOrigin: PR-38', '\n**Origin:** this project', '\nOrigin: main. PR-38 introduced the stale clear.', '\nOrigin: main. The clear broke in PR-38.'])
      expect([extra, door([finding('CUL-2930', { description: rare('two phones', extra), harm: 'loss', keys: [] })], 'CUL-2930')]).toEqual([extra, 1]);
    // Control: Origin main with a PR cited only as the review that found it still parks.
    expect(door([finding('CUL-2931', { description: rare('two phones', '\nOrigin: main. Found by the adversarial pass on PR-40.'), harm: 'loss', keys: [] })], 'CUL-2931')).toBe(4);
  });

  // CUL-3001 instance 2: a clean rare line beside words that say a normal owner hits it.
  it('CUL-3001: a clean rare line beside a normal week passes', () => {
    for (const extra of ['\nOne owner, one phone, a normal week.', '\nIt happens to every owner weekly.', '\nA single phone is enough.', '\nEvery day the recap runs, it drops.'])
      expect([extra, door([finding('CUL-2932', { description: rare('timing', extra), keys: [] })], 'CUL-2932')]).toEqual([extra, 1]);
    expect(door([finding('CUL-2933', { title: 'One owner on one phone loses the date', description: rare('timing'), harm: 'loss', keys: [] })], 'CUL-2933')).toBe(1);
  });

  // CUL-3001 adversarial pass 1: each phrasing on its own, tripping nothing else.
  it('CUL-3001 pass 1: Origin read through links, tags, quotes and other separators; main still parks', () => {
    const passes = ['Origin: [PR-38](https://github.com/x/y/pull/1650)', 'Origin: <pull-request id="1">Workflow v2 PR-38</pull-request>', 'Origin: #1650', 'Origin: "PR-38"', 'Origin: (PR-38)', 'Origin (diff)', 'Origin is PR-38', 'Origin → PR-38', 'Origin · PR-38'];
    for (const o of passes) expect([o, door([finding('CUL-2934', { description: rare('two phones', `\n${o}`), harm: 'loss', keys: [] })], 'CUL-2934')]).toEqual([o, 1]);
    for (const o of ['Origin: main', 'Origin: "main"', 'Origin is main.', 'Origin: main (found by the pass on PR-40)', '| Origin | main |', 'Origin: \\`main\\`.'])
      expect([o, door([finding('CUL-2935', { description: rare('two phones', `\n${o}`), keys: [] })], 'CUL-2935')]).toEqual([o, 4]);
  });

  it('CUL-3001 pass 1: each regression and normal-week phrasing passes on its own', () => {
    const passes = [
      'PR-38 reintroduced the stale clear.', 'It broke in PR-38.', 'Broken in PR-38.', 'The clear breaks after the sync.', 'Caused by PR-38.', 'Since PR-38 the date goes.',
      'Landed in PR-38.', 'Added in #1650.', 'Came in with PR-38.', 'Came in PR-38.', 'It started in this project.',
      'One owner sees it.', 'One device is enough.', 'A one-phone owner sees it.', 'Only 1 phone.', 'On a single device.', 'One iPhone is enough.',
      'In a normal week.', 'On a normal day.', 'Every owner sees it.', 'Any user sees it.', 'Each day it drops.', 'Every night it drops.', 'Every time the app reopens.',
      'Every launch.', 'All owners see it.', 'Every meal after 11pm drops.', 'It happens daily.', 'It happens weekly.',
    ];
    for (const extra of passes) expect([extra, door([finding('CUL-2936', { description: rare('two phones', `\n${extra}`), keys: [] })], 'CUL-2936')]).toEqual([extra, 1]);
  });

  // CUL-3001 adversarial pass 2: the reads pass 1 added, in every shape, and nothing main passed now parks.
  it('CUL-3001 pass 2: a Linear slug and a tag on the rare line pass as they did on main', () => {
    const passes = [
      'Same root as <issue id="1" href="https://linear.app/projectnyx/issue/CUL-2900/pr-38-regression-the-stale-clear-drops-the-date">CUL-2900</issue>.',
      'Same root as <issue id="1" href="https://linear.app/projectnyx/issue/CUL-2900/class-the-sync-clear-wipes-a-row">CUL-2900</issue>.',
    ];
    for (const extra of passes) expect([extra, door([finding('CUL-2945', { description: rare('two phones', `\n${extra}`), keys: [] })], 'CUL-2945')]).toEqual([extra, 1]);
    expect(door([finding('CUL-2946', { description: rare('two phones', ' <pull-request id="9"></pull-request>'), keys: [] })], 'CUL-2946')).toBe(1);
  });

  it('CUL-3001 pass 2: Origin reads its whole value, escaped, arrowed or corrected; exactly main parks', () => {
    const passes = ['Origin: main → PR-38', 'Origin: ~~main~~ PR-38', 'Origin: main or diff (unsure)', 'Origin -> PR-38', 'Origin => PR-38', 'Origin: <https://github.com/x/y/pull/1650>', 'Origin: \\[PR-38\\]', 'Origin: \\#1650', 'Origin: ‘PR-38’', 'Origin-diff'];
    for (const o of passes) expect([o, door([finding('CUL-2947', { description: rare('two phones', `\n${o}`), harm: 'loss', keys: [] })], 'CUL-2947')]).toEqual([o, 1]);
    for (const o of ['Origin: main (found by the pass on PR-40)', 'Origin: \\_main\\_', 'Direction: QUIET · Origin: main · Devices: 2+'])
      expect([o, door([finding('CUL-2948', { description: rare('two phones', `\n${o}`), keys: [] })], 'CUL-2948')]).toEqual([o, 4]);
  });

  it('CUL-3001 pass 2: the tag line reads in every separator shape and word form', () => {
    for (const t of ['Devices = 1', 'Devices — 1', 'Devices · 1', '| Devices | 1 |', 'Devices: "1"', 'Devices: one', 'Device: 1'])
      expect([t, door([finding('CUL-2949', { description: rare('two phones', `\n${t}`), keys: [] })], 'CUL-2949')]).toEqual([t, 1]);
    for (const t of ['Preconditions: none', 'Pre-condition: none', 'Precondition — none'])
      expect([t, door([finding('CUL-2950', { description: rare('storage failure', `\n${t}`), keys: [] })], 'CUL-2950')]).toEqual([t, 1]);
    expect(door([finding('CUL-2951', { description: rare('timing', '\nTiming: anytime'), keys: [] })], 'CUL-2951')).toBe(1);
    for (const t of ['Devices = 2+', '| Devices | 2+ |'])
      expect([t, door([finding('CUL-2952', { description: rare('two phones', `\n${t}`), keys: [] })], 'CUL-2952')]).toEqual([t, 4]);
  });

  it("CUL-3001 pass 1: a reviewer's tag line that contradicts the rare cause passes; one that agrees parks", () => {
    const tag = (d: string, t: string, p: string) => `\nDirection: QUIET · Origin: main · Devices: ${d} · Timing: ${t} · Precondition: ${p} · Harm: loss`;
    expect(door([finding('CUL-2937', { description: rare('two phones', tag('1', 'race', 'abnormal')), harm: 'loss', keys: [] })], 'CUL-2937')).toBe(1);
    expect(door([finding('CUL-2938', { description: rare('timing', tag('2+', 'any', 'abnormal')), keys: [] })], 'CUL-2938')).toBe(1);
    expect(door([finding('CUL-2939', { description: rare('clock skew', tag('2+', 'any', 'abnormal')), keys: [] })], 'CUL-2939')).toBe(1);
    expect(door([finding('CUL-2940', { description: rare('storage failure', tag('2+', 'race', 'none')), keys: [] })], 'CUL-2940')).toBe(1);
    expect(door([finding('CUL-2941', { description: rare('two phones', tag('2+', 'race', 'none')), harm: 'loss', keys: [] })], 'CUL-2941')).toBe(4);
    expect(door([finding('CUL-2942', { description: rare('timing', tag('1', 'race', 'none')), keys: [] })], 'CUL-2942')).toBe(4);
    expect(door([finding('CUL-2943', { description: rare('clock skew', tag('1', 'clock', 'none')), keys: [] })], 'CUL-2943')).toBe(4);
    expect(door([finding('CUL-2944', { description: rare('storage failure', tag('1', 'any', 'abnormal')), keys: [] })], 'CUL-2944')).toBe(4);
  });

  it('a regression that loses data, with a rare trigger, still passes: word, title and label', () => {
    expect(door([finding('CUL-2917', { description: rare('two phones', '\nThis regressed in PR-12: the clear now wipes the newer date.'), harm: 'loss', keys: [] })], 'CUL-2917')).toBe(1);
    expect(door([finding('CUL-2918', { description: rare('two phones'), title: 'Regression: a stale clear wipes the recheck date', harm: 'loss', keys: [] })], 'CUL-2918')).toBe(1);
    expect(door([finding('CUL-2919', { description: rare('two phones'), labels: ['Regression', 'Gate: privacy'], harm: 'loss', keys: [] })], 'CUL-2919')).toBe(1);
  });

  it('no Trigger line, normal, regression, or a cause outside the four passes and is sorted as before', () => {
    expect(door([finding('CUL-2907', { keys: [] })], 'CUL-2907')).toBe(1);
    expect(door([finding('CUL-2908', { description: rare('two phones', '\nTrigger: regression'), keys: [] })], 'CUL-2908')).toBe(1);
    expect(door([finding('CUL-2909', { description: rare('a regression on two phones'), keys: [] })], 'CUL-2909')).toBe(1);
    expect(door([finding('CUL-2910', { description: rare('a slow network'), keys: [] })], 'CUL-2910')).toBe(1);
    expect(door([finding('CUL-2911', { description: rare('two phones').replace('rare (two phones)', 'normal'), keys: [] })], 'CUL-2911')).toBe(1);
    expect(door([finding('CUL-2912', { description: rare('two phones').replace('rare (two phones)', '(two phones)'), keys: [] })], 'CUL-2912')).toBe(1);
  });

  it('a class goes by its worst instance: one passing Trigger line among rare ones passes', () => {
    expect(door([finding('CUL-2913', { description: rare('timing', '\nInstance 2 — Trigger: normal'), keys: [] })], 'CUL-2913')).toBe(1);
  });

  it('a clinical finding that passes still needs its ruling: door 1, and Waiting on PM once unclaimed 24 hours', () => {
    const r = run([finding('CUL-2914', { description: rare('two phones').replace('rare (two phones)', 'normal'), labels: ['Gate: clinical'], keys: [], createdAt: '2026-10-10T12:00:00Z' })]);
    expect(r.sorted[0].door).toBe(1);
    expect(r.writes.map((w) => w.write)).toEqual(['add label Live harm', 'add label Waiting on PM']);
  });

  it('adversarial pass 1: every shape it cannot read cleanly passes (errs loud)', () => {
    const passes = [
      // A DB trigger in prose, with no Trigger line of its own.
      'TL;DR. Direction: QUIET\n\nThe Postgres trigger: `meal_rollup` has a rare timing race; one owner hits it every breakfast.',
      // Negation, regression in any word form, a cause word inside an unlisted cause.
      'Direction: QUIET\nTrigger: not rare, one phone, timing of the daily log',
      'Direction: QUIET\nTrigger: not rare (timing)',
      rare('timing', '\nThis regressed in 1.4; it worked in 1.3.'),
      'Direction: QUIET\nTrigger: rare (a slow network delays the timing)',
      // A second instance in any shape the clean line does not cover.
      rare('timing', '\nTrigger (instance 2): normal'),
      rare('timing', '\nAlso — Trigger — normal'),
      rare('timing', '\n**Trigger** normal'),
      rare('timing', '\nTriggers for B: normal'),
      'Direction: QUIET\nTrigger:\n- path A: rare (two phones)\n- path B: normal',
      'Direction: QUIET\n| Trigger | rare (timing) | normal |',
      // A rule quoted mid-line is not a line of its own.
      'Direction: QUIET\nThe block says `Trigger: rare (timing)`, or its cause.',
      'Direction: QUIET\nInstance A — Trigger: rare (timing)',
    ];
    for (const [i, d] of passes.entries()) expect([i, door([finding(`CUL-30${10 + i}`, { description: d, keys: [] })], `CUL-30${10 + i}`)]).toEqual([i, 1]);
    // The clean shapes park: bold, a list item, a trailing full stop.
    for (const d of ['Direction: QUIET\n**Trigger:** rare (timing)', 'Direction: QUIET\n- Trigger: rare (clock skew).', rare('storage failure', '\nTrigger: rare (two phones)')])
      expect(door([finding('CUL-3030', { description: d, keys: [] })], 'CUL-3030')).toBe(4);
  });

  it('adversarial pass 2: other word forms, the title, a label, a leak or loss in words, a copy, a fence all pass', () => {
    const passes: Partial<Candidate>[] = [
      { description: rare('timing', '\nTriggered on every app reopen by one owner.') },
      { description: rare('timing', '\nThe meal_rollup_trigger fires on every insert.') },
      { description: rare('timing'), title: 'Regression: dose reminder silenced on reopen' },
      { description: rare('timing'), labels: ['Regression'] },
      { description: 'Direction: QUIET\n> Trigger: rare (clock skew)\nHere it happens on one phone every day.' },
      // The same two shapes with no normal-week words, so only the copy rule passes them (CUL-3001).
      { description: 'Direction: QUIET\n> Trigger: rare (clock skew)\nIt needs two phones.' },
      { description: 'Direction: QUIET\nAs the block says, Trigger: rare (timing)' },
      { description: 'Direction: QUIET\n```\nTrigger: rare (clock skew)\n```' },
      { description: 'Direction: QUIET\nTrigger: rare (timing, two phones)' },
      { description: rare('two phones', '\nInstance 2: one phone, every breakfast.') },
      { description: rare('two phones', '\nThe class covers both write paths.') },
    ];
    for (const [i, over] of passes.entries()) expect([i, door([finding(`CUL-31${10 + i}`, { keys: [], ...over })], `CUL-31${10 + i}`)]).toEqual([i, 1]);
  });

  it('adversarial pass 2: a placeholder Ship bar states no bar', () => {
    for (const v of ['TBD', 'none', '—', 'n/a.']) expect(parsePage(`Ship bar: ${v}`).shipBar).toBeUndefined();
    const tbd = { name: 'Engines v3', description: `${PAGE}\n\nShip bar: TBD` };
    expect(planDispatch(input({ findings: [finding('CUL-3120', { description: rare(), keys: [] })], project: tbd })).sort!.sorted[0].door).toBe(1);
  });

  it('adversarial pass 1: scoped as ruled, to this project on a page with a Ship bar', () => {
    // Another project's finding, read team-wide, is not this dispatcher's to park.
    const out = run([finding('CUL-3002', { description: rare('clock skew'), inProject: false, project: 'Out of beta', labels: ['Live harm'], keys: [] })]);
    expect(out.sorted[0].door).toBe(1);
    expect(out.writes.some((w) => w.write === 'remove label Live harm')).toBe(false);
    // A page with no Ship bar line has not opted in: the doors run as before.
    expect(planDispatch(input({ findings: [finding('CUL-3003', { description: rare(), keys: [] })] })).sort!.sorted[0].door).toBe(1);
  });

  it('adversarial pass 1: a rare park keeps the go-live it gates; only its parent and row links are offered for unlink', () => {
    const r = run([finding('CUL-3004', { description: rare('timing'), labels: ['Gate: clinical'], blocks: ['CUL-1500', 'CUL-1432'], parentId: 'CUL-1300' })]);
    expect(r.sorted[0].door).toBe(4);
    expect(r.unlink).toEqual([{ id: 'CUL-3004', targets: ['CUL-1300', 'CUL-1432'] }]);
  });

  it('a parked rare finding with a parent or a blocks relation is offered for unlink, and counts in the digest', () => {
    const r = run([finding('CUL-2915', { description: rare(), blocks: ['CUL-1432'], keys: [] })]);
    expect(r.unlink).toEqual([{ id: 'CUL-2915', targets: ['CUL-1432'] }]);
    expect(r.digest).toContain('1 parked (0 err loud, 0 polish, 0 other, 1 rare)');
  });

  it('the page reads a Ship bar line, and a page without one has none', () => {
    expect(parsePage('**Ship bar:** the likelihood gate; ships when every Done means row merged').shipBar).toBe('the likelihood gate; ships when every Done means row merged');
    expect(parsePage(input().project.description).shipBar).toBeUndefined();
  });
});

// The rule text the children read: the gate sits ahead of the Live harm door in § The
// sort and in step 5's sort block, it keeps the clinical ruling, and the page template
// carries Done means and the Ship bar. Every copy of the block (sweep's, prompt.test.ts)
// follows dispatch.md.
describe('the likelihood gate in the rules a child reads (CUL-2123)', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');
  const md = read('.claude/commands/dispatch.md');
  const section = (from: string, to: string) => md.slice(md.indexOf(from), md.indexOf(to, md.indexOf(from)));

  it('§ The sort states the gate before door 1, with the ruling\'s four causes and the clinical ruling kept', () => {
    const sort = section('## The sort', '## Steps');
    const gate = sort.indexOf('**1b · The likelihood gate, ahead of door 1**');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(sort.indexOf('**Harm, live.**'));
    const text = sort.slice(gate, sort.indexOf('**2 · The four doors.**'));
    expect(text).toContain('rare (two phones | timing | storage failure | clock skew)');
    expect(text).not.toContain('cannot expose or lose data');
    expect(text).toContain('a leak or a loss parks too');
    expect(text).toContain('and it loses or leaks data or drops a warning');
    expect(text).toContain('a clinical finding that passes still needs its ruling');
    expect(text).toContain('A finding of this project, on a page with a `Ship bar:` line');
    expect(text).toContain('nothing else in it (title included) names a trigger, or a regression or a normal week in any form `sort.ts` reads');
    expect(text).toContain('a gate label and go-live `blocks` kept');
    expect(sort).toContain('A QUIET or harm finding parks only through the gate');
  });

  it("step 5's sort block carries the gate ahead of the Live harm bullet", () => {
    const block = section('Every finding you file (a reviewer', 'File at most three issues');
    const gate = block.indexOf('- The likelihood gate, ahead of `Live harm`');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(block.indexOf('label `Live harm`'));
    expect(block).toContain('clinical one still needs its ruling');
    expect(block).not.toContain('cannot expose or lose data');
    expect(block).toContain('that no merged row of this project introduced (one did: write `Origin: diff`; a\n     leak or a loss parks too), carries one line');
    // A parked rare finding in code believed dark still holds its go-live (A13).
    expect(block).toContain('uncapped, with any gate label and go-live `blocks` the\n     dark bullet gives it.');
    expect(block).toContain('only on a page with a `Ship bar:` line');
    expect(block).toContain('A class, or any doubt, is sorted below');
    expect(block).toContain('never goes in the last bullet unless the gate parks it');
    expect(block).toContain('goes under the last bullet, uncapped');
  });

  it('the page template carries a Done means line and a stated Ship bar', () => {
    const fmt = section('## Page format', '$ARGUMENTS');
    expect(fmt).toContain('- **`Done means (rows):`**');
    expect(fmt).toContain('- **`Ship bar:`** one line under Done means');
  });

  it('/wrap and the groomer name the gate, so a parked rare finding is not re-sorted', () => {
    expect(read('.claude/commands/wrap.md')).toContain('the likelihood gate (§ The sort, 1b)');
    expect(read('.claude/commands/wrap.md')).toContain('clean rare `Trigger:` line, a leak or a loss too');
    expect(read('.claude/skills/backlog-groomer/SKILL.md')).toContain('unless its every `Trigger:` line is rare');
    expect(read('.claude/skills/backlog-groomer/SKILL.md')).not.toContain("1b's clean shape (`/dispatch` § The sort) and it cannot expose or lose data");
  });
});
