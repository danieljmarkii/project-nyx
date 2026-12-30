// What two rows of one pet's Signal say together when their builds overlapped (CUL-3465).
import type { CachedFinding, SignalCacheRow } from './signal';
import { raises } from './signalEntry';
import { holdsWarning, withWarningsOf } from './signalKept';

const NOW = Date.parse('2026-12-29T17:00:00Z');
const HOUR = 3_600_000;
const iso = (hoursFromNow: number) => new Date(NOW + hoursFromNow * HOUR).toISOString();
const entry = (finding: object, rank = 0): CachedFinding => ({ rank, text: 'placeholder', finding } as CachedFinding);
const row = (findings: CachedFinding[], over: Partial<SignalCacheRow> = {}): SignalCacheRow => ({
  signalText: null, isBuilding: false, findings, coverage: [], generatedAt: iso(0), expiresAt: iso(24), ...over,
});
const types = (r: SignalCacheRow) => r.findings.map((f) => f.finding.type);

const refusal = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'dog', lastGoodMealIso: iso(-2) };
const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'standard' };
const firm = { ...chronic, tier: 'firm' };
const watched = { ...firm, careState: { state: 'with_vet' } };
const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: iso(-9) };
const callNow = { ...photo, tier: 'call_now', tierReadIso: iso(-1) };
const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'soon', count: 4 };
const worse = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft', currentCount: 5 };
const floor = { ...refusal, trigger: 'sustained_refusal' };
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

  it('puts a call today it adds above one that asks for less, whatever their kinds (CUL-3491)', () => {
    const today = { ...burden, tier: 'today' };
    expect(types(both([refusal, watched, correlation], [today]))).toEqual([
      'symptom_burden', 'intake_decline', 'symptom_chronicity', 'food_symptom_correlation',
    ]);
  });

  it('never carries an insight across', () => {
    const base = row([]);
    expect(withWarningsOf(base, row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)]), NOW)).toBe(base);
  });

  it.each([['a rise in the trial', rise], ['a shortening gap', { type: 'gap_shortening', priorityClass: 'insight' }],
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
    ['a call now that stays in its first day longer', { ...callNow, tierReadIso: iso(-20) }, callNow],
    ['every meal refused, over eating less', refusal, { ...refusal, allRefused: true }],
    ['a cat longer without a good meal', { ...refusal, species: 'cat' }, { ...refusal, species: 'cat', lastGoodMealIso: iso(-23) }],
    ['more episodes', { ...chronic, episodeCount: 5 }, { ...chronic, episodeCount: 6 }],
    ['a higher week', { ...worse, currentCount: 3 }, worse],
    ['a longer run', { ...burden, runDays: 2 }, { ...burden, runDays: 3 }],
    ['more meals refused outright', { ...floor, sustainedRefusal: { meals: 6, refused: 2 } }, { ...floor, sustainedRefusal: { meals: 6, refused: 6 } }],
    ['every meal refused, over more refusals among more meals', { ...floor, sustainedRefusal: { meals: 8, refused: 5 } }, { ...floor, sustainedRefusal: { meals: 4, refused: 4 } }],
    ['a week that began from none', { ...worse, priorCount: 4 }, { ...worse, priorCount: 0 }],
    ['the bigger drop in weight', { ...weight, latest: { kg: 5.5 }, highBefore: { kg: 6 } }, { ...weight, latest: { kg: 4.6 }, highBefore: { kg: 6 } }],
    ['more vomiting in the trial', { ...rise, pooledTrialCount: 4 }, { ...rise, pooledTrialCount: 7 }],
    ['a shorter gap', { type: 'gap_shortening', priorityClass: 'insight', latestGapHours: 40 }, { type: 'gap_shortening', priorityClass: 'insight', latestGapHours: 20 }],
  ])('one warning in two forms is said once, in the louder: %s', (_name, quiet, loud) => {
    expect(both([quiet], [loud]).findings.map((f) => f.finding)).toEqual([loud]);
    const base = row([entry(loud)]);
    expect(withWarningsOf(base, row([entry(quiet)]), NOW)).toBe(base);
  });

  it('two forms as loud as each other: the later built row’s stands', () => {
    const base = row([entry({ ...chronic, firstOnsetIso: iso(-900) })]);
    expect(withWarningsOf(base, row([entry({ ...chronic, firstOnsetIso: iso(-800) })]), NOW)).toBe(base);
  });

  describe('two red-flag cards are read as the engine reads two reads, whichever row is the base', () => {
    const dated = { ...callNow, tierIso: iso(-31), tierReadIso: iso(-30), flaggedIncidentCount: 1, mostRecentFlaggedIso: iso(-31) };
    const today = (hours: number) => ({ ...photo, tier: 'call_today', tierIso: iso(hours), tierReadIso: iso(hours), flaggedIncidentCount: 2, mostRecentFlaggedIso: iso(hours) });
    it.each([
      ['a dated call now, and a call today since: both are said', dated, today(-2), { tier: 'call_now', tierReadIso: iso(-30), laterCallTodayIso: iso(-2), callTodaySaidIso: iso(-2), mostRecentFlaggedIso: iso(-2), flaggedIncidentCount: 2 }],
      ['a dated call now, and a call today from before it: only the call now is', dated, today(-200), { tier: 'call_now', laterCallTodayIso: undefined, callTodaySaidIso: iso(-200) }],
      ['a call today on a later event, though it was written first', { ...dated, tierReadIso: iso(-30) }, { ...today(-29), tierReadIso: undefined, tierIso: iso(-29) }, { laterCallTodayIso: iso(-29) }],
      ['the call today’s fresher stamp, which lifts the banner', dated, { ...dated, callTodaySaidIso: iso(-1) }, { tier: 'call_now', callTodaySaidIso: iso(-1) }],
      ['a call now in its first day, over an older one', dated, callNow, { tierReadIso: iso(-1) }],
      ['a photo that says no call', { ...photo, mostRecentFlaggedIso: iso(-1) }, dated, { tier: 'call_now', mostRecentFlaggedIso: iso(-1) }],
      ['a call with no photo flag, beside a flagged photo', { ...dated, flags: [], callOnly: true, flaggedIncidentCount: 5 }, { ...photo, flaggedIncidentCount: 1, mostRecentFlaggedIso: iso(-3) }, { tier: 'call_now', callOnly: undefined, flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: iso(-3) }],
    ])('%s', (_name, a, b, said) => {
      for (const [x, y] of [[a, b], [b, a]]) {
        const { findings } = both([x], [y]);
        expect(findings).toHaveLength(1);
        expect(findings[0].finding).toMatchObject(said);
      }
    });

    it('a call today from before the newer call now is no longer a later one', () => {
      const older = { ...dated, laterCallTodayIso: iso(-20) };
      const newer = { ...callNow, tierIso: iso(-1) };
      for (const [x, y] of [[older, newer], [newer, older]]) {
        expect((both([x], [y]).findings[0].finding as { laterCallTodayIso?: string }).laterCallTodayIso).toBeUndefined();
      }
    });

    it('names every flag either card saw, and its sentence is the leading card’s', () => {
      const mixed = withWarningsOf(row([{ ...entry({ ...photo, flags: ['foreign_material'] }), text: 'foreign' }]), row([{ ...entry(callNow), text: 'call now' }]), NOW);
      expect(mixed.findings[0]).toMatchObject({ text: 'call now', finding: { flags: ['foreign_material', 'blood'], tier: 'call_now' } });
    });
  });

  it('a cat’s eating card keeps the longer wait and the vomiting, whichever row held each', () => {
    const vomited = { ...refusal, species: 'cat', refusedThenVomited: { vomits: 1 } };
    const waiting = { ...refusal, species: 'cat', lastGoodMealIso: iso(-23) };
    for (const [x, y] of [[vomited, waiting], [waiting, vomited]]) {
      expect(both([x], [y]).findings[0].finding).toMatchObject({ lastGoodMealIso: iso(-23), refusedThenVomited: { vomits: 1 } });
    }
  });

  it('no good meal in a day, said by either row, stands', () => {
    const none = { ...refusal, species: 'cat', noGoodMeal24h: true };
    const vomited = { ...refusal, species: 'cat', noGoodMeal24h: false, lastGoodMealIso: iso(-3), allRefused: true };
    for (const [x, y] of [[none, vomited], [vomited, none]]) expect(both([x], [y]).findings[0].finding).toMatchObject({ noGoodMeal24h: true, allRefused: true });
  });

  it('joined once, neither row read again changes it', () => {
    const cards = [photo, { ...photo, flags: ['foreign_material'] }, callNow, { ...callNow, tierIso: iso(-80), tierReadIso: iso(-72) }, { ...photo, tier: 'call_today', tierIso: iso(-5), tierReadIso: iso(-2) },
      { ...callNow, flags: [], callOnly: true }, refusal, { ...refusal, allRefused: true }, { ...refusal, species: 'cat', lastGoodMealIso: iso(-23) }, { ...refusal, lastGoodMealIso: null, refusedThenVomited: {} }, chronic, firm, watched];
    for (const a of cards) for (const b of cards) {
      const [ra, rb] = [row([entry(a)]), row([entry(b)])];
      const once = withWarningsOf(ra, rb, NOW);
      expect(withWarningsOf(once, rb, NOW)).toBe(once);
      expect(withWarningsOf(once, ra, NOW)).toBe(once);
    }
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

  it.each([['a list that is not one', row([], { findingsUnreadable: true })], ['an entry with nothing in it', row([null as unknown as CachedFinding])],
    ['a class this build does not know', row([entry({ type: 'new_lane', priorityClass: 'urgent' })])]])('%s leaves the mixed row unreadable, never calm', (_name, other) => {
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
