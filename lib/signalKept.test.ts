// What `keepAnswer` asks of two answers about one pet's Signal (CUL-3465, CUL-3471, CUL-3501). How it
// uses them: `lib/signal.test.ts` and, over the server's own save rule, `lib/signalServerOrder.test.ts`.
import type { CachedFinding, SignalCacheRow } from './signal';
import { raises } from './signalEntry';
import { compareStarts, holdsWarning, rowAsk, startsAhead, withWarningsBeside } from './signalKept';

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
  const beside = (ours: object[], kept: object[]) =>
    withWarningsBeside(row(ours.map((f, i) => entry(f, i, 'ours')), { findingsUnreadable: true }), row(kept.map((f, i) => entry(f, i, 'kept'))), NOW);
  const said = (r: SignalCacheRow) => r.findings.map((f) => [f.text, f.finding.type]);

  it('puts each warning in hand above the insights, the most urgent ask first, ranked afresh', () => {
    const mixed = beside([refusal, correlation], [chronic, burden]);
    expect(said(mixed)).toEqual([['kept', 'symptom_burden'], ['ours', 'intake_decline'], ['kept', 'symptom_chronicity'], ['ours', 'food_symptom_correlation']]);
    expect(mixed.findings.map((f) => f.rank)).toEqual([0, 1, 2, 3]);
    expect(mixed).toMatchObject({ findingsUnreadable: true, generatedAt: iso(0), expiresAt: iso(24) });
  });

  it.each([['a rise in the trial', rise], ['a shortening gap', gap]])('carries %s', (_name, finding) => {
    expect(said(beside([], [finding]))).toEqual([['kept', finding.type]]);
  });

  it('never carries an insight, and says no reassuring line beside a warning it carries', () => {
    const ours = row([entry(correlation)], { findingsUnreadable: true });
    expect(withWarningsBeside(ours, row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)]), NOW)).toBe(ours);
    expect(said(beside([stoodDown, improving, correlation], [chronic]))).toEqual([['kept', 'symptom_chronicity'], ['ours', 'food_symptom_correlation']]);
    expect(beside([fall], [rise]).findings.map((f) => f.finding)).toEqual([rise]);
  });

  it.each<[string, object, object, string]>([
    ['asks sooner in the kept row', watched, chronic, 'kept'],
    ['asks sooner in the new row', watched, watched, 'ours'],
    ['asks the same: the newer count stands', { ...chronic, episodeCount: 5 }, { ...chronic, episodeCount: 6 }, 'ours'],
    ['call your vet now, over a card whose call was lost', photo, { ...photo, tier: 'call_now' }, 'kept'],
    ['a photo whose flags were lost', { ...photo, flags: [] }, photo, 'kept'],
    ['a photo that lost one of two', photo, { ...photo, flags: ['blood', 'foreign_material'] }, 'kept'],
    ['the newer photo names more', { ...photo, flags: ['blood', 'foreign_material'] }, photo, 'ours'],
  ])('a warning both hold is one of the two, whole: %s', (_name, ours, kept, whose) => {
    const { findings } = beside([ours], [kept]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toEqual(entry(whose === 'ours' ? ours : kept, 0, whose));
  });
});

it('two photo cards that each say something the other does not are both drawn, and read again change nothing', () => {
  const [ours, kept] = [row([entry({ ...photo, tier: 'call_now' }, 0, 'ours')], { findingsUnreadable: true }), row([entry({ ...photo, flags: ['foreign_material'] }, 0, 'kept')])];
  const both = withWarningsBeside(ours, kept, NOW);
  expect(both.findings.map((f) => [f.text, f.finding])).toEqual([['ours', ours.findings[0].finding], ['kept', kept.findings[0].finding]]);
  expect(withWarningsBeside(ours, both, NOW)).toEqual(both);
});

it('raises: safety and the two rises, and nothing calm', () => {
  expect([refusal, burden, rise, gap].every((f) => raises(entry(f)))).toBe(true);
  expect([correlation, stoodDown, improving, fall].some((f) => raises(entry(f)))).toBe(false);
});
