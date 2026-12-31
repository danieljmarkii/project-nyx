// The one reading of a saved entry (CUL-3471). What each screen does with it: `components/home/SignalZone.damagedRow.test.tsx`.
jest.mock('./supabase', () => ({ supabase: {} }));

import type { CachedFinding } from './signal';
import { readEntries, readEntry } from './signalEntry';
import { visibleFindings } from './signalVisible';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const at = (finding: unknown, over: object = {}) => ({ rank: 0, text: 'x', finding, ...over });
const read = (raw: unknown) => readEntry(raw, 3, NOW);
const SAFETY: Record<string, object> = {
  incident_red_flag: { incidentType: 'stool', flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: '2026-12-29T12:00:00Z', windowDays: 14 },
  intake_decline: { trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9 },
  symptom_burden: { symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: false, tier: 'soon', windowDays: 7 },
  symptom_chronicity: { symptomType: 'vomit', episodeCount: 14, activeWeeks: 5, tier: 'firm', windowDays: 56 },
  symptom_worsening: { symptomType: 'vomit', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 1, tier: 'soft', windowDays: 7 },
  weight_loss: { tier: 'firm' },
};
const refusal = { type: 'intake_decline', priorityClass: 'safety', ...SAFETY.intake_decline };
const fall = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 5, direction: 'improving', windowDays: 14 };
const flat = { ...fall, direction: 'flat' };
const rise = { type: 'trial_response', comparisonDirection: 'more_during_trial', pooledTrialCount: 5, pooledBaselineCount: 1, trialDayNumber: 20, baselineWindowDays: 49 };

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));

it.each(Object.keys(SAFETY))('%s is a warning whatever class it was stored with', (type) => {
  const whole = at({ type, priorityClass: 'safety', ...SAFETY[type] });
  expect(read(whole).entry).toBe(whole);
  for (const priorityClass of [undefined, null, 'insight', 'urgent', 7]) {
    // Stored as calm, the server reads it as calm, so the page may not say its warnings are all known.
    expect(read(at({ type, ...SAFETY[type], priorityClass }))).toEqual({ entry: whole, unreadable: priorityClass === 'insight' });
  }
});

it.each([
  ['nothing', null], ['undefined', undefined], ['a word', 'x'], ['a list', []], ['no finding', { rank: 0, text: 'x' }], ['a null finding', at(null)],
  ['no type', at({ priorityClass: 'safety' })], ['a type that is not a word', at({ type: 7, priorityClass: 'safety' })],
  ['an insight with no class', at({ ...fall, priorityClass: undefined })], ['a type and class this build does not know', at({ type: 'new_lane', priorityClass: 'urgent' })],
  ['a line about a concern gone quiet, with no line', at({ type: 'stood_down', priorityClass: 'insight' }, { text: undefined })],
])('%s: nothing to draw, and it may have been a warning', (_name, raw) => {
  expect(read(raw)).toEqual({ entry: null, unreadable: true });
});

it.each([['a rise in the trial', rise], ['a shortening gap', { type: 'gap_shortening', symptomType: 'vomit' }],
  ['a request to weigh again', { type: 'weight_recheck' }]])('%s with no class is drawn, and said to be unread', (_name, finding) => {
  expect(read(at(finding))).toEqual({ entry: at({ ...finding, priorityClass: 'insight' }), unreadable: true });
});

it('an insight a later server adds is no damage', () => {
  expect(read(at({ type: 'new_lane', priorityClass: 'insight' }))).toMatchObject({ unreadable: false });
});

it('CUL-3651: a warning under a name no warning has is kept, and said to be unread', () => {
  for (const type of ['new_lane', 'reflection', 'gap_shortening', 'stood_down', 'toString']) {
    for (const own of [{}, SAFETY.symptom_burden, SAFETY.symptom_chronicity, SAFETY.symptom_worsening, SAFETY.weight_loss]) {
      const whole = at({ currentCount: 5, priorCount: 2, ...own, type, priorityClass: 'safety' });
      expect(read(whole)).toEqual({ entry: whole, unreadable: true });
    }
  }
});

it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('a type named %s never throws, nor takes the list with it', (type) => {
  const w = at(refusal);
  for (const priorityClass of ['safety', 'insight', undefined]) {
    expect(readEntries([at({ type, priorityClass }), w], NOW).findings).toContain(w);
  }
});

it('a photo’s call survives flags that cannot be read', () => {
  const flag = { type: 'incident_red_flag', priorityClass: 'safety', ...SAFETY.incident_red_flag, tier: 'call_now' };
  for (const [flags, kept] of [[undefined, []], [7, []], [['blood', null], ['blood']]]) {
    expect(read(at({ ...flag, flags }))).toEqual({ entry: at({ ...flag, flags: kept }), unreadable: true });
  }
});

it('an eating warning survives a food label that is not text', () => {
  expect(read(at({ ...refusal, refusedFoodLabel: 7 }))).toEqual({ entry: at(refusal), unreadable: false });
});

it('with no sentence a warning takes its row’s words, and with no rank it leads', () => {
  const { entry } = read({ finding: refusal });
  expect(entry).toMatchObject({ rank: -1, finding: refusal });
  // A rise ranked with the insights keeps its place: ahead of a warning it would take the lead card.
  for (const calm of [flat, { ...rise, priorityClass: 'insight' }]) expect(read({ rank: null, text: 'x', finding: calm }).entry?.rank).toBe(3);
  expect(entry?.text).toMatch(/vet/);
});

it.each([['symptom_burden', 'today'], ['symptom_chronicity', 'firm'], ['symptom_worsening', 'firm']])('%s with a tier that cannot be read asks at its loudest, and is said to be unread', (type, tier) => {
  for (const bad of [undefined, null, 7, 'zz', {}]) {
    const out = read(at({ type, priorityClass: 'safety', ...SAFETY[type], tier: bad }));
    expect(out).toMatchObject({ entry: { finding: { tier } }, unreadable: true });
  }
});

it('a photo whose call cannot be read keeps its shipped ask and is said to be unread; one with no call is whole', () => {
  const flag = { type: 'incident_red_flag', priorityClass: 'safety', ...SAFETY.incident_red_flag };
  // CUL-3537: the call comes off, so a page that reads the entry again still draws it (Record dropped it).
  for (const over of [{ tier: 7 }, { tier: 'someday' }, { tier: 'someday', flags: 7 }]) {
    const { entry, unreadable } = read(at({ ...flag, ...over }));
    expect([unreadable, (entry?.finding as { tier?: unknown }).tier]).toEqual([true, undefined]);
    expect(read(entry)).toEqual({ entry, unreadable: false });
  }
  expect(read(at(flag)).unreadable).toBe(false);
});

it('a week whose count is no number is not drawn', () => {
  for (const over of [{ currentCount: {} }, { priorCount: '3' }]) expect(read(at({ ...flat, ...over }))).toEqual({ entry: null, unreadable: true });
});

describe('a list', () => {
  it('that is not one is unreadable, and an empty one is not', () => {
    for (const raw of [null, undefined, 'x', {}]) expect(readEntries(raw, NOW)).toEqual({ findings: [], unreadable: true });
    expect(readEntries([], NOW)).toEqual({ findings: [], unreadable: false });
  });
  it('keeps the rest in order, and withholds a fall beside what it lost', () => {
    const [w, f, s] = [at(refusal), at(fall), at(flat)] as CachedFinding[];
    expect(readEntries([f, s], NOW)).toEqual({ findings: [f, s], unreadable: false });
    for (const raw of [[null, f, w, s], [f, w, s, null]]) expect(readEntries(raw, NOW)).toEqual({ findings: [w, s], unreadable: true });
  });
  // CUL-3537. `null` ranks are lost ones; each list is as stored.
  it.each([
    ['a rise stored ahead of the only warning goes under it', [['rise', null], ['warning', 1]], ['warning', 'rise']],
    ['so does a calm card', [['calm', null], ['warning', 1]], ['warning', 'calm']],
    ['straight after the last warning, not to the end', [['rise', null], ['warning', 1], ['warning', 2], ['calm', 3]], ['warning', 'warning', 'rise', 'calm']],
    ['one already under the warnings stays where it is', [['warning', 0], ['calm', 1], ['rise', null], ['calm', 3]], ['warning', 'calm', 'rise', 'calm']],
    ['two keep their order', [['rise', null], ['calm', null], ['warning', 5]], ['warning', 'rise', 'calm']],
    ['a warning with no rank still leads, and the rise is under it', [['rise', null], ['calm', 1], ['warning', null]], ['warning', 'rise', 'calm']],
    ['with no warning nothing moves', [['rise', null], ['calm', 1]], ['rise', 'calm']],
  ] as [string, [string, number | null][], string[]][])('a lost place: %s', (_name, stored, drawn) => {
    const cards: Record<string, object> = { rise: { ...rise, priorityClass: 'insight' }, calm: flat, warning: refusal };
    const { findings } = readEntries(stored.map(([kind, rank]) => at(cards[kind], { rank })), NOW);
    const kindOf = (f: CachedFinding) => (f.finding.priorityClass === 'safety' ? 'warning' : f.finding.type === 'reflection' ? 'calm' : 'rise');
    expect(visibleFindings(findings, false, NOW).map(kindOf)).toEqual(drawn);
    expect(readEntries(findings, NOW).findings).toEqual(findings);
  });
  it('read twice says the same', () => {
    const once = readEntries([at({ ...refusal, priorityClass: undefined }), at(flat)], NOW);
    expect(readEntries(once.findings, NOW).findings).toEqual(once.findings);
  });
});
