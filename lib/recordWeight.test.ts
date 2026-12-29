// The distance between two weigh-ins, as Record says it (CUL-3353;
// docs/nyx-weight-log-requirements.md §7 criteria 13, 14 and 16).

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import type { DayNode } from './dayNodes';
import type { PopulationRow } from './historyDays';
import type { HistoryRow } from './historyQueries';
import { setupWeightText, weighInDifference, withWeighInWords } from './recordWeight';
import type { WeightReading } from './weight';
import { lbsToKg } from './weightUnits';

const TODAY = '2026-12-21';
/** Local noon, so the day is the same in every zone. */
const iso = (day: string, h = 12, m = 0) => {
  const [y, mo, d] = day.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m).toISOString();
};
const reading = (day: string, lbs: number, h = 12, m = 0): WeightReading => {
  const at = iso(day, h, m);
  return { weightKg: lbsToKg(lbs), occurredAt: at, createdAt: at };
};

describe('one difference', () => {
  it.each([
    [9.6, 9.7, '0.1 lb less than on Sep 16'],
    [9.9, 9.7, '0.2 lb more than on Sep 16'],
    [9.7, 9.7, 'Same as on Sep 16'],
    [8.1, 9.7, '1.6 lb less than on Sep 16'],
    [61.2, 63.2, '2.0 lb less than on Sep 16'],
  ])('%s lb after %s lb: %s', (now, before, text) => {
    expect(weighInDifference(reading('2026-11-14', now), reading('2026-09-16', before), TODAY)).toBe(text);
  });

  it('is always the gap between the two numbers on screen, to a tenth', () => {
    for (let a = 20; a <= 900; a += 7) {
      for (let step = -30; step <= 30; step++) {
        const b = a + step;
        if (b <= 0) continue;
        const text = weighInDifference(reading('2026-11-14', b / 10), reading('2026-09-16', a / 10), TODAY);
        const want = step === 0 ? 'Same as on Sep 16' : `${(Math.abs(step) / 10).toFixed(1)} lb ${step < 0 ? 'less' : 'more'} than on Sep 16`;
        if (text !== want) throw new Error(`${a / 10} to ${b / 10}: ${text}`);
      }
    }
  });

  it('subtracts what the rows show, not the kilograms under them', () => {
    // 3.65 kg reads 8 lb and 3.7 kg reads 8.2 lb, and the kilograms are 0.11 lb apart.
    const kg = (r: WeightReading, weightKg: number) => ({ ...r, weightKg });
    expect(weighInDifference(kg(reading('2026-11-14', 1), 3.65), kg(reading('2026-09-16', 1), 3.7), TODAY)).toBe('0.2 lb less than on Sep 16');
  });

  it('names the year of a day outside this one, and never the day itself for two on one day', () => {
    expect(weighInDifference(reading('2026-01-04', 8), reading('2025-12-20', 8.2), TODAY)).toBe('0.2 lb less than on Dec 20, 2025');
    expect(weighInDifference(reading('2026-11-14', 8, 18), reading('2026-11-14', 8.2, 9), TODAY)).toBe('0.2 lb less than the one before');
    expect(weighInDifference(reading('2026-11-14', 8, 18), reading('2026-11-14', 8, 9), TODAY)).toBe('Same as the one before');
  });
});

// ── On the rows ──
type Weighed = { id: string; r: WeightReading; at?: string; made?: string; type?: string; kg?: number | null };
const nodeOf = (id: string): DayNode => ({ kind: 'event', id, title: 'Weight', detail: 'as it came', carries: null }) as unknown as DayNode;
const rowOf = ({ id, r, at, made, type = 'weight_check', kg }: Weighed) =>
  ({ id, event_type: type, occurred_at: at ?? r.occurredAt, created_at: made ?? r.createdAt, weight_kg: kg === undefined ? r.weightKg : kg }) as unknown as HistoryRow;

function said(rows: Weighed[], weighIns: WeightReading[], differences = true, notLoaded: Weighed[] = []): Record<string, [string | null, string | null]> {
  const out = withWeighInWords({
    nodes: new Map([['d', rows.map((x) => nodeOf(x.id))]]),
    rows: new Map([['d', rows.map(rowOf)]]),
    weighIns,
    entries: [...rows, ...notLoaded].map((x) => ({ id: x.id, eventType: x.type ?? 'weight_check', occurredAt: x.at ?? x.r.occurredAt })) as unknown as PopulationRow[],
    differences,
    today: TODAY,
  });
  return Object.fromEntries(out.get('d')!.map((n) => (n.kind === 'event' ? [n.id, [n.detail, n.carries]] : [n.id, [null, null]])));
}

const JUN = reading('2026-06-15', 9.7);
const SEP = reading('2026-09-16', 8.2);
const NOV = reading('2026-11-14', 8.1);

describe('the rows', () => {
  it('each is measured from the one before it by date, whatever order they came in; the first says nothing (criterion 13)', () => {
    const rows = [{ id: 'nov', r: NOV }, { id: 'jun', r: JUN }, { id: 'sep', r: SEP }];
    const want = {
      jun: ['9.7 lb', null],
      sep: ['8.2 lb', '1.5 lb less than on Jun 15'],
      nov: ['8.1 lb', '0.1 lb less than on Sep 16'],
    };
    expect(said(rows, [JUN, SEP, NOV])).toEqual(want);
    expect(said(rows, [NOV, JUN, SEP])).toEqual(want);
  });

  it('a server row spells its instants another way and is the same reading (C-40)', () => {
    const server = (s: string) => s.replace('.000Z', '+00:00');
    expect(said([{ id: 'sep', r: SEP, at: server(SEP.occurredAt), made: server(SEP.createdAt!) }], [JUN, SEP]).sep[1]).toBe('1.5 lb less than on Jun 15');
  });

  it('one replaced within its minute says nothing, and nothing is measured from it', () => {
    const wrong = reading('2026-09-16', 82, 12, 0);
    expect(said([{ id: 'wrong', r: wrong, made: iso('2026-09-16', 11) }, { id: 'sep', r: SEP }, { id: 'nov', r: NOV }], [JUN, SEP, NOV])).toEqual({
      wrong: ['82 lb', null],
      sep: ['8.2 lb', '1.5 lb less than on Jun 15'],
      nov: ['8.1 lb', '0.1 lb less than on Sep 16'],
    });
  });

  it('two made at one moment with two numbers: only the one that counts says anything', () => {
    expect(said([{ id: 'other', r: SEP, kg: lbsToKg(82) }, { id: 'sep', r: SEP }], [JUN, SEP])).toEqual({
      other: ['82 lb', null],
      sep: ['8.2 lb', '1.5 lb less than on Jun 15'],
    });
  });

  it('two on one day with a replaced row between them: the time is named, since "the one before" is the wrong row', () => {
    const nine = reading('2026-11-14', 9.7, 9);
    const wrong = reading('2026-11-14', 82, 12, 0);
    const right = { ...reading('2026-11-14', 8.2, 12, 0), occurredAt: new Date(Date.parse(wrong.occurredAt) + 30_000).toISOString() };
    expect(said([{ id: 'nine', r: nine }, { id: 'wrong', r: wrong }, { id: 'right', r: right }], [nine, right]).right[1]).toMatch(/^1\.5 lb less than at 0?9:00/);
    expect(said([{ id: 'nine', r: nine }, { id: 'right', r: right }], [nine, right]).right[1]).toBe('1.5 lb less than the one before');
  });

  it('a correction whose number has not arrived: nothing is measured from what it may replace, on either side', () => {
    const late = { ...SEP, occurredAt: new Date(Date.parse(SEP.occurredAt) + 20_000).toISOString() };
    const rows = [{ id: 'jun', r: JUN }, { id: 'sep', r: SEP }, { id: 'late', r: late, kg: null }, { id: 'nov', r: NOV }];
    const out = said(rows, [JUN, SEP, NOV]);
    expect([out.sep[1], out.nov[1]]).toEqual([null, null]);
    // The same with September not scrolled to yet; an ordinary September does not stop it.
    expect(said([{ id: 'nov', r: NOV }], [JUN, SEP, NOV], true, [rows[1], rows[2]]).nov[1]).toBeNull();
    expect(said([{ id: 'nov', r: NOV }], [JUN, SEP, NOV], true, [rows[1]]).nov[1]).toBe('0.1 lb less than on Sep 16');
  });

  it('a weigh-in whose number is not on this phone is left as it came', () => {
    expect(said([{ id: 'sep', r: SEP, kg: null }], [JUN, SEP]).sep).toEqual(['as it came', null]);
  });

  it('outside the Weight view the value still reads lb, with no difference; another entry is untouched', () => {
    expect(said([{ id: 'nov', r: NOV }, { id: 'meal', r: NOV, type: 'meal' }], [SEP, NOV], false)).toEqual({
      nov: ['8.1 lb', null],
      meal: ['as it came', null],
    });
  });
});

describe('a weight typed at setup', () => {
  it('is said on its own, and never as 0', () => {
    expect(setupWeightText(lbsToKg(12.5))).toBe('12.5');
    for (const none of [null, undefined, 0, -1]) expect(setupWeightText(none)).toBeNull();
  });

  // Criterion 14: nothing here takes one, so with one weigh-in there is nothing to measure from.
  it('leaves the first weigh-in with nothing to say', () => {
    expect(said([{ id: 'nov', r: NOV }], [NOV]).nov).toEqual(['8.1 lb', null]);
  });
});

// ── Criterion 16: §5's words, in every string of the two files ──
const VERDICT =
  /!|%|percent|[↑↓▲▼→←]|\b(stable|steady|health\w*|on track|good|great|better|best weight|worse|fine|normal|ideal|gain\w*|lost|loss|dropp?\w*|down|improv\w*|well)\b/i;

function stringsIn(source: string, tsx: boolean): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile('f', source, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return out;
}

it('the scan reads strings, not comments', () => {
  expect(stringsIn("// good\nconst a = `${n} lb, on track`; const b = <T>Looks stable</T>; const c = 'lb';", true).filter((s) => VERDICT.test(s))).toHaveLength(2);
});

it.each(['lib/recordWeight.ts', 'lib/recordWeightReads.ts', 'components/record/WeightView.tsx'])('%s never says whether a weight is good', (file) => {
  const strings = stringsIn(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), file.endsWith('x'));
  expect(strings.length).toBeGreaterThan(5);
  expect(strings.filter((s) => VERDICT.test(s))).toEqual([]);
});
