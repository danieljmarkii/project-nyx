// The check, tried on Record's 118 merges (CUL-3706). The readout found 21 of them left
// something quieter than main and could not tell for 12 more. None of the 33 may open.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { cutBody, judge, labelAlone, placeLook, readAtHead, type RecordRow } from './recordReplay.ts';
import { lookLines } from './selfMerge.ts';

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
    for (const r of ROWS.filter((x) => x.before.verdict === 'held' && judge(x, 'today').verdict === 'open')) {
      expect([r.pr, ['louder', 'same'].includes(r.placed?.as ?? '')]).toEqual([r.pr, true]);
      for (const l of lookLines(placeLook(r, 'today')).lines) expect(r.input.head?.startsWith(l.to)).toBe(true);
    }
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
