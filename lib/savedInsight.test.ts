// The one rule for an entry saved under an insight's name (CUL-3597). Its lists are held to the engine's
// types by ask/savedWarnings.test.ts, and its readers to each other by savedEntryReaders.test.ts.
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Finding } from '../supabase/functions/generate-signal/detection';
import { templateForFinding } from '../supabase/functions/generate-signal/phrasing';
import { templateStoodDown } from '../supabase/functions/generate-signal/standDown';
import { INSIGHT_TYPES, isInsight, savedKind, VETLESS_INSIGHTS } from './savedInsight';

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

it('CUL-3625: a calm card has its own tiers and no other', () => {
  for (const type of INSIGHT_TYPES) {
    const marker = type === 'stood_down';
    const own = marker ? 'This card has stood down.' : 'Saved words.';
    for (const tier of [undefined, null, ...(marker ? ['firm', 'standard'] : ['early', 'established'])]) expect(isInsight(type, { tier }, own)).toBe(true);
    for (const tier of ['CALL_NOW', 'firm ', 3, {}, '', 'soft', 'soon', ...(marker ? ['early', 'established'] : ['firm', 'standard'])]) expect(isInsight(type, { tier }, own)).toBe(false);
  }
});

describe('CUL-3598: what a warning is, when its name is another’s', () => {
  const NOW = Date.parse('2026-12-31T12:00:00Z');
  const cat = (hours: number, over: object = {}) => ({ trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, noGoodMeal24h: false, lastGoodMealIso: new Date(NOW - hours * 3_600_000).toISOString(), ...over });
  const SOFT_NAMES = ['symptom_worsening', 'symptom_chronicity', 'weight_loss'];

  it('gives way to the eating fields only once they make it a call', () => {
    for (const name of SOFT_NAMES) {
      expect(savedKind(name, cat(23), '', NOW)).toBe(name);
      expect(savedKind(name, cat(24), '', NOW)).toBe('intake_decline');
      expect(savedKind(name, cat(1, { noGoodMeal24h: true }), '', NOW)).toBe('intake_decline');
      expect(savedKind(name, { trigger: 'sustained_refusal', species: 'dog' }, '', NOW)).toBe('intake_decline');
      expect(savedKind(name, cat(30, { species: 'dog' }), '', NOW)).toBe(name);
    }
    expect(savedKind('symptom_burden', { ...cat(30), tier: 'soon' }, '', NOW)).toBe('intake_decline');
    // Words that say "today" are kept by an eating card, and ones that say "now" are not.
    expect(savedKind('weight_loss', cat(30), 'So call your vet today.', NOW)).toBe('intake_decline');
    expect(savedKind('weight_loss', cat(30), 'Call your vet now.', NOW)).toBe('weight_loss');
  });

  it('never takes a call’s name, and a name no warning has gives way at once', () => {
    for (const tier of ['today', undefined, 'zz']) expect(savedKind('symptom_burden', { ...cat(30), tier }, '', NOW)).toBe('symptom_burden');
    expect(savedKind('incident_red_flag', cat(30), '', NOW)).toBe('incident_red_flag');
    expect(savedKind('zzz', cat(1), '', NOW)).toBe('intake_decline');
    expect(savedKind('zzz', {}, '', NOW)).toBe('zzz');
    for (const name of SOFT_NAMES) expect(savedKind(name, { incidentType: 'vomit' } as never, '', NOW)).toBe('incident_red_flag');
  });

  it('a photo’s "now" and a burden’s "today" keep their call under any softer name', () => {
    const now = { incidentType: 'vomit', tier: 'call_now' } as never;
    for (const name of [...SOFT_NAMES, 'intake_decline', 'symptom_burden']) expect(savedKind(name, now, 'Call your vet now.', NOW)).toBe('incident_red_flag');
    for (const name of SOFT_NAMES) {
      expect(savedKind(name, { tier: 'today', symptomType: 'vomit', count: 5 } as never, '', NOW)).toBe('symptom_burden');
      // The tier alone is the damage.
      expect(savedKind(name, { tier: 'today' }, '', NOW)).toBe(name);
    }
    expect(savedKind('zzz', cat(30), 'Call your vet now.', NOW)).toBe('zzz');
  });

  it('one stray field does not turn a card with its own sign or weight into another', () => {
    for (const own of [{ symptomType: 'vomit' }, { highBefore: {} }]) for (const stray of [{ trigger: 'refused_normal_food' }, { noGoodMeal24h: true }, { mostRecentFlaggedIso: null }, { incidentType: 'vomit' }]) {
      for (const name of SOFT_NAMES) expect(savedKind(name, { ...own, ...stray } as never, '', NOW)).toBe(name);
    }
  });
});
