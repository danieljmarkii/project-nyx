// The one rule for an entry saved under an insight's name (CUL-3597). Its lists are held to the engine's
// types by ask/savedWarnings.test.ts, and its readers to each other by savedEntryReaders.test.ts.
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Finding } from '../supabase/functions/generate-signal/detection';
import { templateForFinding } from '../supabase/functions/generate-signal/phrasing';
import { templateStoodDown } from '../supabase/functions/generate-signal/standDown';
import { INSIGHT_TYPES, isInsight, VETLESS_INSIGHTS } from './savedInsight';

const VET = /\byour vet\b|\bvet visit\b/i;
const kg = (v: number) => ({ kg: v, occurredAt: '2026-12-26T09:00:00Z', source: 'clinic', confirmed: true });

/** Every branch of the three sentences that never speak of the owner's vet. */
const VETLESS: Record<string, object[]> = {
  reflection: [
    { currentCount: 1, priorCount: 4, direction: 'improving' }, { currentCount: 2, priorCount: 4, direction: 'improving', density: { comparable: false } },
    { currentCount: 2, priorCount: 2, direction: 'flat' },
  ],
  weight_recheck: [
    { loneLow: true, latest: kg(3.7), highBefore: kg(4.4) }, { loneLow: false, latest: kg(3.7), highBefore: { ...kg(4.4), confirmed: false } },
    { loneLow: true, latest: kg(1), highBefore: kg(1.001) },
  ].map((f) => ({ ...f, latestDay: '2026-12-26', highBeforeDay: '2026-09-30', latestEnteredDay: '2026-12-28' })),
  gap_shortening: [{ recentGapsHours: [96, 48, 20] }, { recentGapsHours: [96, 72, 48] }],
};

it('the names whose sentence never speaks of a vet are the ones the engine’s templates say', () => {
  expect(Object.keys(VETLESS).sort()).toEqual([...VETLESS_INSIGHTS].sort());
  for (const [type, facts] of Object.entries(VETLESS)) for (const f of facts) for (const pet of ['Rex', 'Vet']) {
    const finding = { type, priorityClass: 'insight', symptomType: 'vomit', windowDays: 7, ...f };
    const text = templateForFinding(finding as unknown as Finding, pet);
    expect(text).not.toMatch(VET);
    expect(isInsight(type, finding, text)).toBe(true);
    expect(isInsight(type, finding, `${text} Worth a word with your vet.`)).toBe(false);
  }
});

it('both of the marker’s sentences are the marker’s, and Ask’s own copy of its words is this one', () => {
  for (const tier of ['firm', 'standard'] as const) {
    const marker = { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', tier, recencyDays: 14 };
    expect(isInsight('stood_down', marker, templateStoodDown(marker as never, 'Rex'))).toBe(true);
    for (const text of ['Worth booking a vet visit.', '', null, undefined, 7]) expect(isInsight('stood_down', marker, text)).toBe(false);
  }
  const words = (file: string) => /MARKER_WORDS_RE = (.+?);?\n/.exec(readFileSync(join(__dirname, '..', file), 'utf8'))?.[1];
  expect(words('lib/savedInsight.ts')).toBeTruthy();
  expect(words('supabase/functions/ask/answer.ts')).toBe(words('lib/savedInsight.ts'));
});

it('a call in the tier or the words is never an insight’s, and a name nobody writes is not one', () => {
  for (const type of INSIGHT_TYPES) {
    const own = type === 'stood_down' ? 'This card has stood down.' : 'Saved words.';
    expect(isInsight(type, {}, own)).toBe(true);
    for (const tier of ['call_now', 'call_today', 'today']) expect(isInsight(type, { tier }, own)).toBe(false);
    for (const call of ['Call your vet now.', 'Call your vet today.', 'Worth a call to your vet today.']) expect(isInsight(type, {}, `${own} ${call}`)).toBe(false);
  }
  for (const type of ['zz', '', 'constructor']) expect(isInsight(type, {}, 'Saved words.')).toBe(false);
});
