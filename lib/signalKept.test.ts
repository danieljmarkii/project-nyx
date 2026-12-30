// What `keepAnswer` asks of two answers about one pet's Signal (CUL-3465, CUL-3471, CUL-3501). How it
// uses them: `lib/signal.test.ts` and, over the server's own save rule, `lib/signalServerOrder.test.ts`.
import type { CachedFinding, SignalCacheRow } from './signal';
import { raises } from './signalEntry';
import { compareStarts, holdsWarning, rowAsk, startsAhead, withWarningsBeside, type Standing } from './signalKept';

const NOW = Date.parse('2026-12-29T17:00:00Z');
const HOUR = 3_600_000;
const iso = (hoursFromNow: number) => new Date(NOW + hoursFromNow * HOUR).toISOString();
const entry = (finding: object, rank = 0, text = 'placeholder'): CachedFinding => ({ rank, text, finding } as CachedFinding);
const row = (findings: CachedFinding[], over: Partial<SignalCacheRow> = {}): SignalCacheRow => ({
  signalText: null, isBuilding: false, findings, coverage: [], generatedAt: iso(0), expiresAt: iso(24), ...over,
});

const refusal = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'dog', lastGoodMealIso: iso(-2) };
const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'standard' };
const watched = { ...chronic, careState: { state: 'with_vet' } };
const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: iso(-9) };
const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'today', count: 4 };
const correlation = { type: 'food_symptom_correlation', priorityClass: 'insight', symptomType: 'itch', protein: 'chicken' };
const rise = { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial' };
const fall = { ...rise, comparisonDirection: 'fewer_during_trial' };
const gap = { type: 'gap_shortening', priorityClass: 'insight' };
const stoodDown = { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit' };
const improving = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'improving' };

describe('compareStarts', () => {
  it.each([
    ['a second later', '2026-12-29T17:00:01+00:00', '2026-12-29T17:00:00.999999+00:00'],
    ['a microsecond later', '2026-12-29T17:00:00.123457+00:00', '2026-12-29T17:00:00.123456+00:00'],
    ['digits Postgres trimmed', '2026-12-29T17:00:00.12+00:00', '2026-12-29T17:00:00.119999+00:00'],
    ['another zone', '2026-12-29T18:00:00+00:00', '2026-12-29T18:30:00+01:00'],
  ])('%s', (_name, later, earlier) => {
    expect(compareStarts(later, earlier)).toBeGreaterThan(0);
    expect(compareStarts(earlier, later)).toBeLessThan(0);
  });
  it('says neither for one instant in two spellings, or a start it cannot read', () => {
    expect(compareStarts('2026-12-29T17:00:00Z', '2026-12-29T17:00:00.000000+00:00')).toBe(0);
    const start = '2026-12-29T17:00:00.123+00:00';
    for (const odd of [null, '', 'soon', 'infinity']) for (const pair of [[odd, start], [start, odd]]) expect(compareStarts(pair[0], pair[1])).toBe(0);
  });
});

it('a start is ahead past a minute, and an unread one never is', () => {
  expect([iso(1 / 30), iso(1 / 120), iso(-1), null, 'soon'].map((s) => startsAhead(s, NOW))).toEqual([true, false, false, false, false]);
});

it('a row asks as soon as its most urgent warning, then for what it could not read, then for nothing', () => {
  const asks = [row([entry({ ...photo, tier: 'call_now' })]), row([entry(chronic), entry(burden)]), row([entry(chronic)]), row([entry(watched)]), row([entry(stoodDown)], { findingsUnreadable: true }), row([entry(correlation), entry(fall)])].map((r) => rowAsk(r, NOW));
  expect(asks).toEqual([...asks].sort((a, b) => a - b));
  expect(new Set(asks).size).toBe(asks.length);
});

it('holdsWarning: a warning, a rise, or a part it could not read', () => {
  expect([row([entry(refusal)]), row([entry(rise)]), row([], { findingsUnreadable: true })].every(holdsWarning)).toBe(true);
  expect([row([]), row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)])].some(holdsWarning)).toBe(false);
});

describe('withWarningsBeside', () => {
  const beside = (ours: object[], kept: object[], standing: Standing = 'damaged') =>
    withWarningsBeside(row(ours.map((f, i) => entry(f, i, 'ours')), { findingsUnreadable: true }), row(kept.map((f, i) => entry(f, i, 'kept'))), standing, undefined, NOW);
  const cards = (r: SignalCacheRow) => r.findings.map((f) => [f.text, f.finding.type]);

  it('puts each warning in hand above the insights, the most urgent ask first, ranked afresh', () => {
    const mixed = beside([refusal, correlation], [chronic, burden]);
    expect(cards(mixed)).toEqual([['kept', 'symptom_burden'], ['ours', 'intake_decline'], ['kept', 'symptom_chronicity'], ['ours', 'food_symptom_correlation']]);
    expect(mixed.findings.map((f) => f.rank)).toEqual([0, 1, 2, 3]);
    expect(mixed).toMatchObject({ findingsUnreadable: true, generatedAt: iso(0), expiresAt: iso(24) });
  });

  it.each([['a rise in the trial', rise], ['a shortening gap', gap]])('carries %s', (_name, finding) => {
    expect(cards(beside([], [finding]))).toEqual([['kept', finding.type]]);
  });

  it('never carries an insight, and says no reassuring line beside a warning it carries', () => {
    const ours = row([entry(correlation)], { findingsUnreadable: true });
    expect(withWarningsBeside(ours, row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)]), 'damaged', undefined, NOW)).toBe(ours);
    expect(cards(beside([stoodDown, improving, correlation], [chronic]))).toEqual([['kept', 'symptom_chronicity'], ['ours', 'food_symptom_correlation']]);
    expect(beside([fall], [rise]).findings.map((f) => f.finding)).toEqual([rise]);
  });

  const said = (tier: string, hoursAgo: number, flags = ['blood']) => ({ ...photo, tier, flags, tierIso: iso(-hoursAgo), tierReadIso: iso(-hoursAgo) });
  const fed = { ...refusal, species: 'cat', lastGoodMealIso: iso(-2) };
  const unfed = { ...fed, lastGoodMealIso: iso(-30), noGoodMeal24h: true };

  it.each<[string, Standing, object, object, string[]]>([
    ['a newer row’s own card stands', 'newer', { ...photo, flags: [] }, said('call_now', 1), ['ours']],
    ['a damaged row’s readable card stands: the newer count', 'damaged', { ...chronic, episodeCount: 5 }, { ...chronic, episodeCount: 6 }, ['ours']],
    ['and the good meal it knew of', 'damaged', fed, unfed, ['ours']],
    ['a rise takes the place of the fall', 'damaged', fall, rise, ['other']],
    ['neither known newer: the one that asks sooner', 'either', watched, chronic, ['other']],
    ['the same, the other way round', 'either', unfed, fed, ['ours']],
    ['a photo whose call was lost, under one that says call now', 'damaged', said('call_today', 1), said('call_now', 1), ['other']],
    ['a photo whose flags were lost', 'damaged', { ...photo, flags: [] }, photo, ['other']],
    ['a photo that lost one of two', 'damaged', photo, { ...photo, flags: ['blood', 'foreign_material'] }, ['other']],
    ['a photo that names more', 'damaged', { ...photo, flags: ['blood', 'foreign_material'] }, photo, ['ours']],
    ['today’s call now, over one from days ago', 'damaged', said('call_now', 2), said('call_now', 120), ['ours']],
    ['today’s call now that lost its flag: an older call never stands in for it', 'damaged', said('call_now', 2, []), said('call_now', 120), ['ours', 'other']],
    ['today’s call today, beside a call now from days ago', 'damaged', said('call_today', 2), said('call_now', 120), ['ours', 'other']],
    ['a call now with no read time is never dated, so a dated one never stands in for it', 'damaged', said('call_now', 2), { ...said('call_now', 5), tierReadIso: undefined }, ['other']],
    ['two photos that each name a flag the other does not', 'damaged', said('call_now', 2), { ...photo, flags: ['foreign_material'] }, ['ours', 'other']],
  ])('a card both hold: %s', (_name, standing, ours, theirs, whose) => {
    const [mine, other] = [row([entry(ours, 0, 'ours')], { findingsUnreadable: true }), row([entry(theirs, 0, 'other')])];
    const both = withWarningsBeside(mine, other, standing, undefined, NOW);
    // Each is one row's own card, word for word.
    expect(both.findings.map((f) => f.text).sort()).toEqual([...whose].sort());
    for (const f of both.findings) expect(f.finding).toEqual(f.text === 'ours' ? ours : theirs);
    // Read again, it changes nothing.
    expect(withWarningsBeside(mine, both, standing, undefined, NOW).findings.map((f) => f.text).sort()).toEqual([...whose].sort());
  });
});

it('a card put beside a row earlier is not taken for that row’s own: a later one that asks sooner replaces it', () => {
  const cat = { ...refusal, species: 'cat' };
  const damaged = row([entry(chronic, 0, 'ours')], { findingsUnreadable: true });
  const mixed = withWarningsBeside(damaged, row([entry(cat, 0, 'first')]), 'damaged', undefined, NOW);
  const both = withWarningsBeside(mixed, row([entry({ ...cat, noGoodMeal24h: true, lastGoodMealIso: iso(-30) }, 0, 'second')]), 'damaged', damaged, NOW);
  expect(both.findings.map((f) => f.text)).toEqual(['second', 'ours']);
});

it('raises: safety and the two rises, and nothing calm', () => {
  expect([refusal, burden, rise, gap].every((f) => raises(entry(f)))).toBe(true);
  expect([correlation, stoodDown, improving, fall].some((f) => raises(entry(f)))).toBe(false);
});
