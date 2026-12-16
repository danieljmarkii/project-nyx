// The findings cap and the class stop (CUL-2992), driven through the real planner on the
// retro-4 fixture: PR-23's session files findings `relatedTo` CUL-1300, and a class
// (a screen) collects its third issue.

import { APP_CONFIG, finding, input, tagged } from './fixtures/sort-retro4.ts';
import { CLASS_STOP_AT, FINDINGS_CAP, findingsLine, findingsPerRow, heldRows, isSafety, unreadSurfaces } from './findingsCap.ts';
import { planDispatch, type PlanInput } from './plan.ts';
import { checksOf, findStalls } from './stall.ts';
import * as F from './fixtures/stall-1084.ts';

const LAUNCHED = '2026-10-11T10:00:00Z';
const LAUNCH = { project: 'Engines v3', row: '23', issue: 'CUL-1300', session: 'session_23', branch: 'claude/engines-v3-pr23-1011', at: LAUNCHED, how: 'picked' as const };
// A polish finding (`neither`, no blocks): parked, never harm, so it counts against the cap.
const polish = (id: string, over = {}) => finding(id, { description: tagged('neither'), kind: 'polish', keys: [], arm: undefined, ...over });
const plan = (over: Partial<PlanInput>) => planDispatch(input({ launches: [LAUNCH], ...over }));
const row23 = (over: Partial<PlanInput>) => plan(over).findingsByRow.find((r) => r.row === 'PR-23');

describe('the findings cap', () => {
  it(`counts what a row's session filed relatedTo its issue; ${FINDINGS_CAP} is at the cap, not over it`, () => {
    const r = row23({ findings: ['CUL-2001', 'CUL-2002', 'CUL-2003'].map((id) => polish(id)) });
    expect(r).toMatchObject({ row: 'PR-23', counted: ['CUL-2001', 'CUL-2002', 'CUL-2003'], over: false });
  });

  it('the fourth puts the row over, and the line names every one to fold', () => {
    const p = plan({ findings: ['CUL-2001', 'CUL-2002', 'CUL-2003', 'CUL-2004'].map((id) => polish(id)) });
    expect(p.findingsByRow[0]).toMatchObject({ row: 'PR-23', over: true });
    expect(findingsLine(p.findingsByRow)).toBe(
      'Findings per row (cap 3, safety uncapped): PR-23 4 over the cap: its merge note waits until CUL-2001, CUL-2002, CUL-2003, CUL-2004 fold into one class issue',
    );
  });

  it('a safety finding is never counted: Live harm, either Gate label, or the sort reading it as harm', () => {
    const findings = [
      polish('CUL-2001'),
      polish('CUL-2002'),
      polish('CUL-2003'),
      polish('CUL-2004', { labels: ['Live harm'] }),
      polish('CUL-2005', { labels: ['gate: clinical'] }),
      polish('CUL-2006', { labels: ['Gate: privacy'] }),
      finding('CUL-2007'), // QUIET on a live key: the sort's harm read, no label yet
    ];
    const r = row23({ findings })!;
    expect(r.counted).toEqual(['CUL-2001', 'CUL-2002', 'CUL-2003']);
    expect(r.safety.sort()).toEqual(['CUL-2004', 'CUL-2005', 'CUL-2006', 'CUL-2007']);
    expect(r.over).toBe(false);
    expect(findingsLine([r])).toBe('Findings per row (cap 3, safety uncapped): PR-23 3 + 4 safety');
  });

  it('isSafety reads the labels case- and space-insensitively', () => {
    expect(isSafety({ id: 'x', labels: ['LIVE HARM'] }, new Set())).toBe(true);
    expect(isSafety({ id: 'x', labels: ['Polish'] }, new Set(['x']))).toBe(true);
    expect(isSafety({ id: 'x', labels: ['Polish'] }, new Set())).toBe(false);
  });

  it('a finding filed before the launch, a closed one, or one related to another row is not the row\'s', () => {
    const findings = [
      polish('CUL-2001'),
      polish('CUL-2002'),
      polish('CUL-2003'),
      polish('CUL-2004', { createdAt: '2026-10-11T09:59:00Z' }),
      polish('CUL-2005', { open: false }),
      polish('CUL-2006', { relatedTo: ['CUL-1400'] }),
    ];
    expect(row23({ findings })).toMatchObject({ counted: ['CUL-2001', 'CUL-2002', 'CUL-2003'], over: false });
  });

  it('a relaunch counts from the earliest launch', () => {
    const relaunch = { ...LAUNCH, session: 'session_23b', at: '2026-10-11T13:00:00Z' };
    const r = row23({ launches: [relaunch, LAUNCH], findings: ['CUL-2001', 'CUL-2002', 'CUL-2003', 'CUL-2004'].map((id) => polish(id)) });
    expect(r?.over).toBe(true);
  });

  it('another project\'s launch is not counted here', () => {
    expect(plan({ launches: [{ ...LAUNCH, project: 'Loose ends' }], findings: [polish('CUL-2001')] }).findingsByRow).toEqual([]);
    expect(findingsLine([])).toBe('Findings per row (cap 3, safety uncapped): none filed');
  });

  it('a --row launch is keyed by its issue', () => {
    const p = findingsPerRow({ alias: 'Engines v3', launches: [{ ...LAUNCH, row: 'CUL-1777', issue: 'CUL-1777' }], page: plan({}).page, findings: [polish('CUL-2001', { relatedTo: ['CUL-1777'] })], harm: new Set(), liveHarm: new Set() });
    expect(p).toEqual([{ row: 'CUL-1777', issues: ['CUL-1777'], counted: ['CUL-2001'], safety: [], over: false, safetyRow: false }]);
  });

  it('a safety-fix row over the cap still gets its merge note: Live harm or a Gate: label on its issue', () => {
    const four = ['CUL-2001', 'CUL-2002', 'CUL-2003', 'CUL-2004'].map((id) => polish(id));
    expect(heldRows(plan({ findings: four }).findingsByRow)).toEqual(['PR-23']);
    for (const label of ['Live harm', 'Gate: clinical', 'gate:privacy']) {
      const p = plan({ findings: four, issues: { ...input().issues, 'CUL-1300': { id: 'CUL-1300', state: 'Todo', labels: [label] } } });
      expect(p.findingsByRow[0]).toMatchObject({ over: true, safetyRow: true });
      expect(heldRows(p.findingsByRow)).toEqual([]);
      expect(findingsLine(p.findingsByRow)).toBe(
        'Findings per row (cap 3, safety uncapped): PR-23 4 over the cap: fold CUL-2001, CUL-2002, CUL-2003, CUL-2004 into one class issue (a safety fix: its merge note is never held)',
      );
    }
  });

  it('a project finding with no surface is listed as unread, closed ones included; one outside the project is not', () => {
    expect(unreadSurfaces([polish('CUL-2001'), polish('CUL-2002', { open: false }), polish('CUL-2003', { inProject: false }), polish('CUL-2004', { surface: 'Home' })])).toEqual(['CUL-2001', 'CUL-2002']);
  });

  it('over the cap, the stall note is held and says why; at the cap it is sent', () => {
    const base = { now: '2026-10-06T17:48:00Z', alias: F.ALIAS, launches: [F.LAUNCH], prs: [F.pr1084(checksOf(F.RUNS_FINAL))], sessions: { [F.SESSION]: 'review_ready' as const }, parked: [], wakes: [], notes: [] };
    const [held] = findStalls({ ...base, overCap: ['CUL-1621'] });
    expect(held).toEqual({ row: 'CUL-1621', session: F.SESSION, pr: 1084, kind: 'stalled', heldBy: 'over the findings cap: fold its findings into one class issue first' });
    expect(held.note).toBeUndefined();
    const [sent] = findStalls({ ...base, overCap: [] });
    expect(sent.note).toBeDefined();
    expect(sent.heldBy).toBeUndefined();
  });
});

describe('the class stop', () => {
  // The paperwork screen's shape (CUL-3062 to CUL-3099): issues in one class, one per wake.
  const cls = (id: string, at: string, over = {}) => polish(id, { surface: 'Visit summary · paperwork screen', createdAt: at, relatedTo: [], ...over });
  const two = [cls('CUL-3062', '2026-10-09T10:00:00Z'), cls('CUL-3070', '2026-10-10T10:00:00Z', { open: false })];
  const third = cls('CUL-3099', '2026-10-11T10:00:00Z');

  it(`${CLASS_STOP_AT - 1} issues in a class: no stop`, () => {
    expect(plan({ findings: two }).alarms).toEqual([]);
  });

  it('the third, closed ones counted, stops the class and asks for one design brief on the newest open issue', () => {
    const p = plan({ findings: [...two, third] });
    expect(p.alarms).toHaveLength(1);
    expect(p.alarms[0]).toMatchObject({ kind: 'class-stop', root: 'CUL-3099', count: 3, under: ['CUL-3062', 'CUL-3070', 'CUL-3099'], stopgap: false });
    expect(p.alarms[0].fork).toBe(
      'visit summary · paperwork screen has 3 issues (CUL-3062, CUL-3070, CUL-3099). Post one design brief on CUL-3099: what keeps failing, and whether the approach needs to change.',
    );
  });

  it('the surface is read case- and space-insensitively', () => {
    const p = plan({ findings: [...two, { ...third, surface: '  VISIT summary ·  paperwork screen ' }] });
    expect(p.alarms.map((a) => a.kind)).toEqual(['class-stop']);
  });

  it('it holds an unlaunched row whose issue is in the class, and a door-3 candidate in it', () => {
    const rowIssue = cls('CUL-1400', '2026-10-08T10:00:00Z'); // PR-40's own issue is an instance
    const door3 = cls('CUL-3100', '2026-10-11T11:00:00Z', { blocks: ['CUL-1300'] }); // neither, blocks on-path PR-23
    const p = plan({ launches: [], findings: [...two, rowIssue, door3] });
    const a = p.alarms.find((x) => x.kind === 'class-stop')!;
    expect(a.holdsRows).toEqual(['40']);
    expect(a.holdsCandidates).toEqual(['CUL-3100']);
    expect(p.verdicts.find((v) => v.row === '40')!.reasons).toContain('class stop: 4 issues on visit summary · paperwork screen, design brief first');
    expect(p.alarmHeld['CUL-3100']).toBe('class stop: 4 issues on visit summary · paperwork screen, design brief first');
  });

  it('it never holds a Live harm row: the stop holds new rows, not stopgaps', () => {
    const p = plan({
      launches: [],
      issues: { ...input().issues, 'CUL-1400': { id: 'CUL-1400', state: 'Todo', labels: ['Live harm'] } },
      findings: [...two, cls('CUL-1400', '2026-10-08T10:00:00Z')],
    });
    expect(p.alarms[0].holdsRows).toEqual([]);
    expect(p.verdicts.find((v) => v.row === '40')!.reasons.join()).not.toMatch(/class stop/);
  });

  it('a running row is not held', () => {
    const p = plan({ launches: [{ ...LAUNCH, row: '40', issue: 'CUL-1400', session: 'session_40' }], sessions: { session_40: 'working' }, findings: [...two, cls('CUL-1400', '2026-10-08T10:00:00Z')] });
    expect(p.alarms[0].holdsRows).toEqual([]);
  });

  it('the PM\'s Class ruled resets the count; three more after it stop it again', () => {
    const ruled = { 'Visit summary · paperwork screen': '2026-10-10T12:00:00Z' };
    expect(plan({ findings: [...two, third], classRulings: ruled }).alarms).toEqual([]);
    const after = ['CUL-3101', 'CUL-3102'].map((id, i) => cls(id, `2026-10-11T1${i + 1}:00:00Z`));
    expect(plan({ findings: [...two, third, ...after], classRulings: ruled }).alarms[0]).toMatchObject({ count: 3, under: ['CUL-3099', 'CUL-3101', 'CUL-3102'] });
  });

  it('once briefed, it names where the brief is and waits for the ruling', () => {
    const p = plan({ findings: [...two, { ...third, classBrief: true }] });
    expect(p.alarms[0].fork).toBe(
      "visit summary · paperwork screen has 3 issues (CUL-3062, CUL-3070, CUL-3099); the design brief is on CUL-3099. Its rows wait for the PM's **Class ruled** comment.",
    );
  });

  it('a finding outside the project, or with no surface, counts toward no class', () => {
    expect(plan({ findings: [...two, { ...third, inProject: false }] }).alarms).toEqual([]);
    expect(plan({ findings: [...two, { ...third, surface: ' ' }] }).alarms).toEqual([]);
  });

  it('issues filed in the same minute list in issue order, and the brief goes on the highest', () => {
    const t = '2026-10-11T10:00:00Z';
    const a = plan({ findings: [cls('CUL-3105', t), cls('CUL-3104', t), cls('CUL-3103', t)] }).alarms[0];
    expect(a).toMatchObject({ root: 'CUL-3105', under: ['CUL-3103', 'CUL-3104', 'CUL-3105'] });
  });

  it('two classes count apart', () => {
    expect(plan({ findings: [...two, { ...third, surface: 'Home' }] }).alarms).toEqual([]);
  });

  it('app config is untouched by either count', () => {
    expect(input().appConfig).toBe(APP_CONFIG);
  });
});
