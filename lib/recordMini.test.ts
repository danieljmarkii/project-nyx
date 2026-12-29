import { TODAY, fixtureFacts } from './__fixtures__/recordPage';
import { MINI_H, MINI_W, SHELF_MIN, miniDrawingOf, shelfWidthsOf } from './recordMini';
import { recordViewsOf } from './recordViews';
import { recordWeeksOf } from './recordWeeks';

const facts = fixtureFacts();
const views = recordViewsOf(facts, TODAY);
const weeks = recordWeeksOf(facts, TODAY);
const weights = [{ week: 4, value: 4.4 }, { week: 26, value: 3.7 }];
const drawingOf = (key: string) => miniDrawingOf({ facts, weeks, view: views.find((v) => v.key === key)!, views, weights });

it('draws each view in its own ink, inside its box', () => {
  expect(Object.fromEntries(views.map((v) => [v.key, drawingOf(v.key).marks.map((m) => m.ink)]))).toEqual({
    all: ['symptom', 'meal'],
    vomit: ['symptom'],
    diarrhea: ['symptom'],
    cough_sneeze: ['symptom'],
    lethargy: ['symptom'],
    noticed: ['look'],
    weight: ['weight'],
    eating: ['meal', 'treat'],
    medicine: ['dose'],
  });
  for (const v of views) {
    for (const m of drawingOf(v.key).marks) {
      for (const [, x, y] of m.d.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)) {
        expect(Number(x)).toBeGreaterThanOrEqual(-0.1);
        expect(Number(x)).toBeLessThanOrEqual(MINI_W);
        expect(Number(y)).toBeGreaterThanOrEqual(0);
        expect(Number(y)).toBeLessThanOrEqual(MINI_H);
      }
    }
  }
});

it('is a dashed ring for Weight before the first weigh-in, and only then', () => {
  const none = { ...views.find((v) => v.kind === 'weight')!, hasEntry: false };
  expect(miniDrawingOf({ facts, weeks, view: none, views, weights: [] })).toEqual({ marks: [], ring: true });
  expect(views.every((v) => !drawingOf(v.key).ring)).toBe(true);
});

it.each([312, 367, 382, 422])('at %i points the row fits whole, or its last visible icon is plainly cut', (width) => {
  const sets = [['All', 'Weight'], ['All', 'Vomiting', 'Weight', 'Eating'], ['All', 'Vomiting', 'Itching', 'Weight', 'Eating'], ['All', 'Vomiting', 'Coughs and sneezes', 'Itching', 'Noticed', 'Weight', 'Eating', 'Medicine']];
  for (const labels of sets) {
    const widths = shelfWidthsOf(labels, width, 1);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(SHELF_MIN);
    const total = widths.reduce((a, b) => a + b, 0);
    if (total <= width) continue;
    let left = 0;
    const cut = widths.find((w) => (left + w > width ? true : ((left += w), false)))!;
    expect(width - left).toBeGreaterThanOrEqual(16);
    expect(left + cut - width).toBeGreaterThanOrEqual(16);
  }
});
