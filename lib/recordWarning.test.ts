// Which safety finding leads, and what it opens (CUL-3333). What it says is held against Home's
// own row in `components/record/WarningStrip.test.tsx`.
jest.mock('./supabase', () => ({ supabase: {} }));

import { leadingWarning, warningDoor } from './recordWarning';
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
const lead = (...findings: object[]) => {
  const { lead: l, unsaid } = leadingWarning(set(...findings), NOW);
  return { lead: l?.finding ?? null, unsaid };
};

describe('which leads', () => {
  it('the first safety finding, whatever is ranked above it', () => {
    expect(lead(fall, refusal, chronic).lead).toBe(refusal);
    expect(lead(fall, refusal)).toEqual({ lead: refusal, unsaid: false });
    expect(lead(fall)).toEqual({ lead: null, unsaid: false });
    expect(lead()).toEqual({ lead: null, unsaid: false });
  });
  it('one that still asks is never behind one the vet knows about', () => {
    expect(lead(watched, refusal).lead).toBe(refusal);
    expect(lead(watched).lead).toBe(watched);
  });
  it('one with no words is reported, and the next one said', () => {
    expect(lead(unknown)).toEqual({ lead: null, unsaid: true });
    expect(lead(unknown, chronic)).toEqual({ lead: chronic, unsaid: true });
  });
  it('a second warning is reported, whichever leads and whether or not the vet knows (CUL-3473)', () => {
    expect(lead(chronic, weight)).toEqual({ lead: chronic, unsaid: true });
    expect(lead(refusal, weight)).toEqual({ lead: refusal, unsaid: true });
    expect(lead(watched, refusal)).toEqual({ lead: refusal, unsaid: true });
  });
  it('a request for a second weigh-in is no warning, so it never leads and never holds the summary back (CUL-3463)', () => {
    const recheck = { type: 'weight_recheck', priorityClass: 'insight', latestDay: '2026-11-14' };
    expect(lead(recheck)).toEqual({ lead: null, unsaid: false });
    expect(lead(recheck, chronic)).toEqual({ lead: chronic, unsaid: false });
  });
  it('a weight warning is said, with every other field missing too (CUL-1414)', () => {
    expect(lead(weight)).toEqual({ lead: weight, unsaid: false });
    expect(lead({ type: 'weight_loss', priorityClass: 'safety' }).unsaid).toBe(false);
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
