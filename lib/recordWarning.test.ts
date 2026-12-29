// Which safety findings are said, in what order, and what each opens (CUL-3333). What it says is held against Home's
// own row in `components/record/WarningStrip.test.tsx`.
jest.mock('./supabase', () => ({ supabase: {} }));

import { gapWarning, liveWarnings, warningDoor } from './recordWarning';
import type { CachedFinding, SignalFinding } from './signal';

const NOW = Date.parse('2026-12-28T18:00:00Z');
const chronic = {
  type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12,
  daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', tier: 'firm', windowDays: 56,
};
const watched = { ...chronic, careState: { state: 'with_vet', text: 'Your vet knows.' } };
const refusal = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9 };
const weight = { type: 'weight_loss', priorityClass: 'safety', tier: 'firm' };
const unknown = { type: 'someday_loss', priorityClass: 'safety', tier: 'firm' };
const fall = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 5, direction: 'improving', windowDays: 14 };
const set = (...findings: object[]): CachedFinding[] => findings.map((finding, rank) => ({ rank, text: 'x', finding: finding as SignalFinding }));
const live = (...findings: object[]) => {
  const { said, unsaid } = liveWarnings(set(...findings), NOW);
  return { said: said.map((s) => s.finding), unsaid };
};

describe('which are said, and in what order', () => {
  it('every safety finding, in Home’s order, and nothing that is not one (CUL-3473)', () => {
    expect(live(fall, refusal, chronic, weight)).toEqual({ said: [refusal, chronic, weight], unsaid: false });
    expect(live(fall)).toEqual({ said: [], unsaid: false });
    expect(live()).toEqual({ said: [], unsaid: false });
  });
  it('by rank, whatever order the row holds them in', () => {
    const [first, second] = set(refusal, weight);
    expect(liveWarnings([second, first], NOW).said).toEqual([first, second]);
  });
  it('one that still asks is never below one the vet knows about, and both are said', () => {
    expect(live(watched, refusal, weight).said).toEqual([refusal, weight, watched]);
    expect(live(watched).said).toEqual([watched]);
  });
  it('one with no words is reported, and the others said', () => {
    expect(live(unknown)).toEqual({ said: [], unsaid: true });
    expect(live(unknown, chronic, weight)).toEqual({ said: [chronic, weight], unsaid: true });
  });
  it('a request for a second weigh-in is no warning: not said, and holding nothing back (CUL-3463)', () => {
    const recheck = { type: 'weight_recheck', priorityClass: 'insight', latestDay: '2026-11-14' };
    expect(live(recheck)).toEqual({ said: [], unsaid: false });
    expect(live(recheck, chronic, refusal)).toEqual({ said: [chronic, refusal], unsaid: false });
  });
  it('a weight warning is said, with every other field missing too (CUL-1414)', () => {
    expect(live(weight)).toEqual({ said: [weight], unsaid: false });
    expect(live({ type: 'weight_loss', priorityClass: 'safety' }).unsaid).toBe(false);
  });
});

describe('what it opens', () => {
  const door = (finding: object) => warningDoor(finding as SignalFinding);
  const flag = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'stool', flags: ['blood'], mostRecentFlaggedIso: new Date(2026, 11, 20, 23, 30).toISOString(), flaggedIncidentCount: 1, windowDays: 14 };
  it('a symptom’s own view, over all time', () => {
    expect(door({ ...chronic, symptomType: 'cough' }).request).toEqual({ filter: { kind: 'type', type: 'cough' }, window: { kind: 'all' } });
  });
  it('the weigh-ins for a weight warning: Record’s Weight view (CUL-1414)', () => {
    expect(door(weight)).toEqual({ request: { filter: { kind: 'type', type: 'weight_check' }, window: { kind: 'all' } }, hint: 'Opens the weigh-ins' });
  });
  it('the owner’s own day of a photo, and of a read when the read is the whole card', () => {
    expect(door(flag).request.landOn).toBe('2026-12-20');
    expect(door({ ...flag, flags: [], callOnly: true, tier: 'call_today', tierIso: new Date(2026, 11, 22, 9).toISOString() }).request.landOn).toBe('2026-12-22');
  });
  it('a date or a symptom that cannot be read opens everything, never nothing', () => {
    expect(door({ ...flag, mostRecentFlaggedIso: 'x' }).request).toEqual({ filter: { kind: 'all' }, window: { kind: 'all' } });
    expect(door({ ...chronic, symptomType: 'someday' }).request.filter).toEqual({ kind: 'all' });
  });
});

describe('the vomiting-gap warning', () => {
  const server = { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', recentGapsHours: [144, 72, 48, 24] };
  it('this phone’s sentence first, and it opens the vomits', () => {
    expect(gapWarning('Gaps.', set(server))).toEqual({
      words: { above: [], headline: 'Gaps.', rest: [], below: [], spoken: 'Warning. Gaps.' },
      door: { request: { filter: { kind: 'type', type: 'vomit' }, window: { kind: 'all' } }, hint: 'Opens the vomits' },
    });
  });
  it('the server’s when the phone has none, from its hours and never its stored sentence, and it is still reported unsaid', () => {
    const said = gapWarning(null, set(chronic, server));
    expect(said?.words.headline).toBe('Gaps between vomiting episodes are getting shorter — 6 days, then 3, then 2, then 1.');
    expect(live(chronic, server)).toEqual({ said: [chronic], unsaid: true });
  });
  it('neither, or one that cannot be read, says nothing and never throws', () => {
    expect(gapWarning(null, set(chronic))).toBeNull();
    for (const bad of [{ recentGapsHours: 'x' }, { recentGapsHours: [] }, { recentGapsHours: [null, 3] }, { symptomType: undefined }]) expect(gapWarning(null, set({ ...server, ...bad }))).toBeNull();
    expect(gapWarning(null, [null as unknown as CachedFinding])).toBeNull();
  });
});
