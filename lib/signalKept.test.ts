// What two rows of one pet's Signal say together when their builds overlapped (CUL-3465).
import type { CachedFinding, SignalCacheRow } from './signal';
import { holdsWarning, raises, withWarningsOf } from './signalKept';

const NOW = Date.parse('2026-12-29T17:00:00Z');
const HOUR = 3_600_000;
const iso = (hoursFromNow: number) => new Date(NOW + hoursFromNow * HOUR).toISOString();
const entry = (finding: object, rank = 0): CachedFinding => ({ rank, text: 'placeholder', finding } as CachedFinding);
const row = (findings: CachedFinding[], over: Partial<SignalCacheRow> = {}): SignalCacheRow => ({
  signalText: null, isBuilding: false, findings, coverage: [], generatedAt: iso(0), expiresAt: iso(24), ...over,
});
const types = (r: SignalCacheRow) => r.findings.map((f) => f.finding.type);

const refusal = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'dog', lastGoodMealIso: iso(-2) };
const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'soft' };
const firm = { ...chronic, tier: 'firm' };
const watched = { ...firm, careState: { state: 'with_vet' } };
const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'] };
const callNow = { ...photo, tier: 'call_now', tierReadIso: iso(-1) };
const weight = { type: 'weight_loss', priorityClass: 'safety' };
const correlation = { type: 'food_symptom_correlation', priorityClass: 'insight', symptomType: 'itch', protein: 'chicken' };
const rise = { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial' };
const fall = { ...rise, comparisonDirection: 'fewer_during_trial' };
const stoodDown = { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit' };
const improving = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'improving' };

const both = (base: object[], other: object[]) => withWarningsOf(row(base.map((f, i) => entry(f, i))), row(other.map((f, i) => entry(f, i))), NOW);

describe('withWarningsOf', () => {
  it('adds a warning the base lacks, ahead of its insights, ranked afresh', () => {
    const mixed = both([correlation], [refusal]);
    expect(types(mixed)).toEqual(['intake_decline', 'food_symptom_correlation']);
    expect(mixed.findings.map((f) => f.rank)).toEqual([0, 1]);
  });

  it('keeps the base’s own warnings beside it, in the engine’s order', () => {
    expect(types(both([chronic, correlation], [weight, photo, refusal]))).toEqual([
      'incident_red_flag', 'intake_decline', 'weight_loss', 'symptom_chronicity', 'food_symptom_correlation',
    ]);
  });

  it('never carries an insight across', () => {
    const base = row([]);
    expect(withWarningsOf(base, row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)]), NOW)).toBe(base);
  });

  it.each([['a rise in the trial', rise], ['a shortening gap', { type: 'gap_shortening', priorityClass: 'insight' }],
    ['a class this build does not know', { type: 'new_lane', priorityClass: 'urgent' }],
    ['a safety type stored without its class', { ...refusal, priorityClass: 'insight' }]])('carries %s', (_name, finding) => {
    expect(both([], [finding]).findings).toHaveLength(1);
  });

  it('drops every reassuring line from a mixed row, and a rise replaces the fall', () => {
    expect(types(both([stoodDown, improving, fall, correlation], [chronic]))).toEqual(['symptom_chronicity', 'food_symptom_correlation']);
    expect(both([fall], [rise]).findings.map((f) => f.finding)).toEqual([rise]);
  });

  it.each([
    ['a firmer tier', chronic, firm],
    ['one that asks, over one the vet knows about', watched, chronic],
    ['a call now, over a photo with no call', photo, callNow],
    ['a call now in its first day, over a dated one', { ...callNow, tierReadIso: iso(-72) }, callNow],
    ['a call today, over a dated call now', { ...callNow, tierReadIso: iso(-72) }, { ...photo, tier: 'call_today', tierReadIso: iso(-2) }],
    ['a dated call now a later read followed with a call today', { ...callNow, tierReadIso: iso(-72) }, { ...callNow, tierReadIso: iso(-72), laterCallTodayIso: iso(-2) }],
    ['a call now that stays in its first day longer', { ...callNow, tierReadIso: iso(-20) }, callNow],
    ['every flag the photos showed', { ...photo, flags: ['foreign_material'] }, { ...photo, flags: ['blood', 'foreign_material'] }],
    ['more flagged photos', { ...photo, flaggedIncidentCount: 1 }, { ...photo, flaggedIncidentCount: 3 }],
    ['every meal refused, over eating less', refusal, { ...refusal, allRefused: true }],
    ['a cat longer without a good meal', { ...refusal, species: 'cat' }, { ...refusal, species: 'cat', lastGoodMealIso: iso(-23) }],
    ['more episodes', { ...chronic, episodeCount: 5 }, { ...chronic, episodeCount: 6 }],
    ['a higher week', { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft', currentCount: 3 }, { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft', currentCount: 5 }],
    ['a longer run', { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'soon', count: 4, runDays: 2 }, { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'soon', count: 4, runDays: 3 }],
  ])('one warning in two forms is said once, in the louder: %s', (_name, quiet, loud) => {
    expect(both([quiet], [loud]).findings.map((f) => f.finding)).toEqual([loud]);
    const base = row([entry(loud)]);
    expect(withWarningsOf(base, row([entry(quiet)]), NOW)).toBe(base);
  });

  it('two forms as loud as each other: the other row’s is said, since the server may hold it', () => {
    const blood = { ...photo, flags: ['blood'] };
    const foreign = { ...photo, flags: ['foreign_material'] };
    expect(both([foreign], [blood]).findings.map((f) => f.finding)).toEqual([blood]);
  });

  it('a warning the vet knows about goes under one that asks', () => {
    expect(types(both([watched], [{ type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft' }]))).toEqual(['symptom_worsening', 'symptom_chronicity']);
  });

  it('a second read of the same row changes nothing', () => {
    const once = both([correlation], [refusal]);
    expect(withWarningsOf(once, row([entry(refusal)]), NOW)).toBe(once);
  });

  it('is stamped as the base, and runs out when the first of the two does', () => {
    const other = row([entry(refusal)], { generatedAt: iso(-1), expiresAt: iso(1) });
    expect(withWarningsOf(row([]), other, NOW)).toMatchObject({ generatedAt: iso(0), expiresAt: iso(1) });
    expect(withWarningsOf(row([], { expiresAt: iso(0.5) }), other, NOW).expiresAt).toBe(iso(0.5));
  });

  it.each([['a list that is not one', row([], { findingsUnreadable: true })], ['an entry with nothing in it', row([null as unknown as CachedFinding])]])('%s leaves the mixed row unreadable, never calm', (_name, other) => {
    expect(holdsWarning(other)).toBe(true);
    const mixed = withWarningsOf(row([entry(correlation)]), other, NOW);
    expect(mixed).toMatchObject({ findingsUnreadable: true });
    expect(types(mixed)).toEqual(['food_symptom_correlation']);
    expect(withWarningsOf(mixed, other, NOW)).toBe(mixed);
  });
});

it('raises: safety and the two rises, and nothing calm', () => {
  expect([refusal, weight, rise, { type: 'gap_shortening', priorityClass: 'insight' }].every((f) => raises(entry(f)))).toBe(true);
  expect([correlation, stoodDown, improving, fall].some((f) => raises(entry(f)))).toBe(false);
});
