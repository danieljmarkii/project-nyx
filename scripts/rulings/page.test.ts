// The page's own gate (CUL-2878): docs/ruling-sheet.html's tap rules, run from the
// committed page itself, so the source that publishes is the source tested. On a
// never-list row nothing is preselected and no tap can be built without a choice and a
// confirm; elsewhere the team's recommendation is preselected and one tap rules.

import * as fs from 'node:fs';
import * as path from 'node:path';

type Row = { issue: string; options: { key: string; text: string }[]; recommended: string | null; neverList: boolean; briefId: string; cls: string; kept: string };
type Logic = {
  initialChoice(r: Row): string | null;
  stepsFor(r: Row): number;
  canSubmit(r: Row, choice: string | null, step: number): { ok: boolean; why?: string };
  buildTap(r: Row, choice: string | null, step: number, chosenAt: string | null, now: string): Record<string, unknown>;
  agreementByClass(rows: Row[], taps: Record<string, unknown>[]): { cls: string; agreed: number; ruled: number }[];
};

const html = fs.readFileSync(path.join(__dirname, '../../docs/ruling-sheet.html'), 'utf8');
function logic(): Logic {
  const m = /<script id="sheet-logic">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('docs/ruling-sheet.html has no <script id="sheet-logic">');
  const g: { RulingLogic?: Logic } = {};
  new Function('globalThis', m[1])(g);
  return g.RulingLogic as Logic;
}

const opts = [{ key: 'a', text: 'one' }, { key: 'b', text: 'two' }];
const never: Row = { issue: 'CUL-9001', options: opts, recommended: 'a', neverList: true, briefId: 'c1', cls: 'clinical', kept: 'stakes' };
const scope: Row = { ...never, issue: 'CUL-9002', neverList: false, cls: 'scope', kept: 'scope' };

describe('the page on a never-list row', () => {
  const L = logic();
  it('preselects nothing, even with a recommendation', () => expect(L.initialChoice(never)).toBeNull());
  it('cannot be submitted without an explicit choice', () => {
    expect(L.canSubmit(never, L.initialChoice(never), 2)).toEqual({ ok: false, why: 'Choose an option first.' });
    expect(() => L.buildTap(never, null, 2, null, '2026-11-29T09:00:00Z')).toThrow('Choose an option first.');
  });
  it('cannot be submitted on the choice tap alone', () => {
    expect(L.stepsFor(never)).toBe(2);
    expect(L.canSubmit(never, 'a', 1).ok).toBe(false);
    expect(() => L.buildTap(never, 'a', 1, '2026-11-29T09:00:00Z', '2026-11-29T09:00:03Z')).toThrow('Tap Confirm');
  });
  it('stores both tap times once confirmed', () => {
    expect(L.buildTap(never, 'b', 2, '2026-11-29T09:00:00Z', '2026-11-29T09:00:03Z')).toMatchObject({
      issue: 'CUL-9001', option: 'b', at: '2026-11-29T09:00:00Z', confirmedAt: '2026-11-29T09:00:03Z', briefId: 'c1', cls: 'clinical', agreed: false, appliedAt: null,
    });
  });
  it('refuses an option the brief does not offer', () => expect(L.canSubmit(never, 'z', 2).ok).toBe(false));
  it('fails closed: a row missing its flag, or a stakes row marked one-tap, preselects nothing and needs the confirm', () => {
    const { neverList: _drop, ...bare } = never;
    const { neverList: _d2, ...bareScope } = scope;
    for (const r of [bare as Row, { ...never, neverList: false }, bareScope as Row]) {
      expect(L.initialChoice(r)).toBeNull();
      expect(L.stepsFor(r)).toBe(2);
      expect(L.canSubmit(r, 'a', 1).ok).toBe(false);
    }
  });
});

describe('the page elsewhere', () => {
  const L = logic();
  it('preselects the recommendation and rules on one tap', () => {
    expect(L.initialChoice(scope)).toBe('a');
    expect(L.stepsFor(scope)).toBe(1);
    expect(L.buildTap(scope, 'a', 1, null, '2026-11-29T09:00:00Z')).toMatchObject({ at: '2026-11-29T09:00:00Z', confirmedAt: null, agreed: true });
  });
  it('counts agreement only for complete taps on the current brief', () => {
    const taps = [
      { issue: 'CUL-9001', option: 'a', at: '2026-11-29T09:00:00Z', confirmedAt: '2026-11-29T09:00:03Z', briefId: 'c1' },
      { issue: 'CUL-9002', option: 'b', briefId: 'c1' },
    ];
    expect(L.agreementByClass([never, scope], taps)).toEqual([{ cls: 'clinical', agreed: 1, ruled: 1 }, { cls: 'scope', agreed: 0, ruled: 1 }]);
    expect(L.agreementByClass([never], [{ issue: 'CUL-9001', option: 'a', briefId: 'c1' }])).toEqual([]);
    expect(L.agreementByClass([never], [{ issue: 'CUL-9001', option: 'a', confirmedAt: 'x', briefId: 'old' }])).toEqual([]);
  });
});
