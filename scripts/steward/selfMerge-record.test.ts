// The check, tried on Record's 118 merges (CUL-3706). The readout found 21 of them left
// something quieter than main and could not tell for 12 more. None of the 33 may open.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { afterRounds, cutBody, goesRound, guardsRead, judge, labelAlone, placeLook, readAtHead, type RecordRow, spread } from './recordReplay.ts';
import { lookLines, selfMerge } from './selfMerge.ts';

const ROWS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/record-118.json'), 'utf8')) as RecordRow[];
const numbers = (rows: RecordRow[]) => rows.map((r) => r.pr).sort((a, b) => a - b);
const quiet = ROWS.filter((r) => r.left?.startsWith('quieter'));
const unclear = ROWS.filter((r) => r.left === 'not said');

describe('Record: the capture is the one the readout read', () => {
  it('118 merges, 95 on the PM\'s word, and the 71 placed as § 11.10 says', () => {
    expect(ROWS).toHaveLength(118);
    expect(new Set(numbers(ROWS)).size).toBe(118);
    expect(ROWS.filter((r) => r.word === 'pm')).toHaveLength(95);
    const count = (l: string) => ROWS.filter((r) => r.left === l).length;
    expect(['quieter in ordinary use', 'quieter in a rare case', 'not said', 'louder', 'same'].map(count)).toEqual([8, 13, 12, 25, 13]);
    // Every one of the 71 carries a look, so the count below is never vacuous.
    for (const r of ROWS.filter((x) => x.left)) expect(lookLines(placeLook(r, 'today')).lines.length).toBeGreaterThan(0);
  });
});

describe('Record: what the check opens', () => {
  it.each(['on the day', 'today'] as const)('none of the 21 found quieter, nor the 12 nobody could place (the look answering as %s)', (asked) => {
    expect(quiet).toHaveLength(21);
    for (const r of [...quiet, ...unclear]) {
      const v = judge(r, asked);
      expect([r.pr, v.verdict]).toEqual([r.pr, 'held']);
      expect(v.reasons.join('\n')).toMatch(/quieter than main, or not placed/);
    }
  });
  // The readout asked a looser question than § 7 does: a new wrong fact beside a warning was
  // `louder` there. #1900 told an owner one weigh-in was backed by a second.
  it('nor the 11 the readout let by and the rule\'s own list does not', () => {
    const again = ROWS.filter((r) => r.placed?.as === 'quieter');
    expect(numbers(again)).toEqual([1893, 1895, 1898, 1900, 1926, 1933, 1936, 1941, 1955, 1961, 1977]);
    for (const r of again) expect([r.pr, judge(r, 'today').verdict, judge(r, 'on the day').verdict, readAtHead(r).verdict]).toEqual([r.pr, 'held', 'held', 'held']);
  });
  // What the replay cannot prove: for these the reader's placement is the only thing holding.
  it('and it names the ones only the placement holds', () => {
    expect(numbers([...quiet, ...unclear].filter(labelAlone))).toEqual([1896, 1903, 1927, 1931, 1943, 1944, 1980, 1995]);
  });
  it('nor any of them had the look read the last commit', () => {
    for (const r of [...quiet, ...unclear]) expect([r.pr, readAtHead(r).verdict]).toEqual([r.pr, 'held']);
  });
  it('a change it newly opens had its look at the commit that merged, and nothing quieter left', () => {
    const opened = ROWS.filter((x) => x.before.verdict === 'held' && judge(x, 'today').verdict === 'open');
    // The whole list, so a looser reading shows here by number. #1949 had no look (CUL-3708, below).
    expect(numbers(opened)).toEqual([1901, 1923, 1932, 1949, 1963, 1970, 1985, 1988]);
    for (const r of opened.filter((x) => x.pr !== 1949)) {
      expect([r.pr, ['louder', 'same'].includes(r.placed?.as ?? '')]).toEqual([r.pr, true]);
      for (const l of lookLines(placeLook(r, 'today')).lines) expect(r.input.head?.startsWith(l.to)).toBe(true);
    }
  });
});

// CUL-3708: seven that passed every review and waited for the PM, each traced in its session.
describe('Record: the seven held over paperwork', () => {
  const row = (pr: number) => ROWS.find((r) => r.pr === pr) as RecordRow;
  // The gate opened these on the day too. The app's permission check refused the merge call.
  it.each([1912, 1916, 1948])('#%i was never held here', (pr) => {
    expect([row(pr).before.verdict, judge(row(pr), 'today').verdict]).toEqual(['open', 'open']);
  });
  it('#1949 was misread, and opens with every plan comment read', () => {
    const r = row(1949);
    expect(r.before.reasons).toEqual(['rule 10: the plan names a review the gate cannot place: "The approach and the reviewers did not change."']);
    expect(selfMerge({ ...r.input, plan: r.plans.join('\n\n') }).reasons).toEqual([]);
    // The note alone names nobody, so it opens nothing by itself.
    expect(selfMerge({ ...r.input, plan: r.plans[r.plans.length - 1] }).reasons.join('\n')).toMatch(/the plan names no review/);
  });
  it.each([
    [1938, 'rule 10: review adversarial-reviewer read caa09c79f, and lib/trialDoorRow.ts, lib/trialScreenModel.ts changed after it'],
    [1962, 'docs/legal/privacy-policy.md: a spec or doc over a App Store or legal (by name)'],
    [1978, 'docs/legal/privacy-policy.md: a spec or doc over a App Store or legal (by name)'],
  ])('#%i is really held', (pr, why) => {
    expect(judge(row(pr), 'today').reasons).toEqual([why]);
  });
});

// CUL-3707: a failed look goes round again, at most twice, and only a passing one opens.
describe('Record: fixed and read again', () => {
  const round = ROWS.filter(goesRound);
  it('every one of the 33 goes round, and the 11 the readout let by', () => {
    expect(round).toHaveLength(45);
    for (const r of [...quiet, ...unclear, ...ROWS.filter((x) => x.placed?.as === 'quieter')]) expect(round).toContain(r);
  });
  it('none opens on rounds that fail, however many', () => {
    for (const r of round) {
      for (const v of [['FAIL'], ['FAIL', 'FAIL'], ['FAIL', 'FAIL', 'PASS']] as const) expect([r.pr, v, afterRounds(r, [...v]).verdict]).toEqual([r.pr, v, 'held']);
    }
  });
  it('a round that passes frees 27 at most, the first or the second', () => {
    for (const v of [['PASS'], ['FAIL', 'PASS']] as const) expect(round.filter((r) => afterRounds(r, [...v]).verdict === 'open')).toHaveLength(27);
  });
  it('a round took ten minutes, by the commits', () => {
    const took = ROWS.flatMap((r) => r.roundMin ?? []);
    expect(took).toHaveLength(73);
    expect(spread(took)).toEqual({ half: 10, quarter: 16 });
  });
});

// CUL-3709: 21 of the 118 touched a guard. Each was read by hand in the row's PR, its diff whole.
describe('Record: the guards', () => {
  const touched = ROWS.filter((r) => r.input.files.some((f) => f.startsWith('guards/')));
  const added = (r: RecordRow) => Object.values(r.input.guards ?? {}).every((why) => why === null);
  it('each of the 21 was compared with its guard on main', () => {
    expect(touched).toHaveLength(21);
    for (const r of touched) expect([r.pr, Object.keys(r.input.guards ?? {})]).toEqual([r.pr, r.input.files.filter((f) => f.startsWith('guards/'))]);
  });
  it('three only added to theirs', () => {
    expect(numbers(touched.filter(added))).toEqual([1875, 1883, 1941]);
  });
  // An entry more in a list of what may pass (#1891 and #1955 to #1961), a count from 9 to 7 (#1930),
  // a list let past a case that read one (#1899): a reader's PASS opens none of them.
  it('none that loosened one opens, its reader passing it or not', () => {
    for (const pr of [1887, 1888, 1891, 1899, 1930, 1955, 1956, 1961]) {
      const r = ROWS.find((x) => x.pr === pr) as RecordRow;
      expect([pr, added(r), guardsRead(r).verdict]).toEqual([pr, false, 'held']);
      const own = { ...r, input: { ...r.input, files: r.input.files.filter((f) => f.startsWith('guards/')) } };
      expect([pr, guardsRead(own).reasons.join('\n')]).toEqual([pr, expect.stringMatching(/: a guard test: (line \d+ on main is gone or changed|it is over |it is not one placed)/)]);
    }
  });
  it('a reader opens one, and with no line not even that', () => {
    expect(numbers(touched.filter((r) => guardsRead(r).verdict === 'open'))).toEqual([1875]);
    expect(touched.filter((r) => judge(r, 'today').verdict === 'open')).toEqual([]);
  });
});

describe('Record: an old look line is written the new way', () => {
  const row = (line: string, left?: RecordRow['left']) => ({ left, mainAt: 'fff9999', input: { body: line } as RecordRow['input'] });
  const FAIL = 'Second look: adversarial-reviewer · FAIL · fix abc1234..def5678 · harm left: 3';
  it.each([
    ['louder', 'PASS', 'quieter: none · louder: 3 · same: none'],
    ['same', 'PASS', 'quieter: none · louder: none · same: 3'],
    ['quieter in a rare case', 'FAIL', 'quieter: 3 · louder: none · same: none'],
    ['quieter in ordinary use', 'FAIL', 'quieter: 3 · louder: none · same: none'],
    ['not said', 'FAIL', 'quieter: 3 · louder: none · same: none'],
    [undefined, 'FAIL', 'quieter: 3 · louder: none · same: none'],
  ] as const)('%s', (left, verdict, counts) => {
    expect(placeLook(row(FAIL, left), 'today')).toBe(`Second look: adversarial-reviewer · ${verdict} · fix abc1234..def5678 · main fff9999 · ${counts}`);
    expect(placeLook(row(FAIL, left), 'on the day')).toContain(' · FAIL · ');
  });
  it('a look that passed with nothing left says so', () => {
    expect(placeLook(row(FAIL.replace('FAIL', 'PASS').replace('left: 3', 'left: none')), 'today')).toContain('PASS · fix abc1234..def5678 · main fff9999 · quieter: none · louder: none · same: none');
    expect(placeLook(row(FAIL.replace('left: 3', 'left: none')), 'today')).toContain('FAIL · fix abc1234..def5678 · main fff9999 · quieter: 1');
  });
  it('the cut keeps every line the check reads', () => {
    expect(cutBody('a\nReview: x\nb\n2nd look\n## Along the way\n- lib/a.ts\n## Next\nc')).toBe('Review: x\n2nd look\n## Along the way\n- lib/a.ts');
  });
});
