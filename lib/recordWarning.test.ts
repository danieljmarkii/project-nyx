// Which safety findings are said, in what order, and what each opens (CUL-3333). What it says is held against Home's
// own row in `components/record/WarningStrip.test.tsx`.
jest.mock('./supabase', () => ({ supabase: {} }));

import { gapWarnings, liveWarnings, warningDoor, warningWords } from './recordWarning';
import type { CachedFinding, SignalFinding } from './signal';
import { readEntries } from './signalEntry';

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
    expect(live(fall, refusal, weight, chronic)).toEqual({ said: [refusal, weight, chronic], unsaid: false });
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
  it('one that says to call today is above one that says to book, whatever the server ranked first', () => {
    const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: false, tier: 'soon', windowDays: 7 };
    const thenVomited = { ...refusal, trigger: 'refused_then_vomited', noGoodMeal24h: true, refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: '2026-12-27T12:00:00Z', firstLocalDay: '2026-12-27', windowMinutes: 30 } };
    expect(live(burden, weight, thenVomited, watched).said).toEqual([thenVomited, burden, weight, watched]);
    // Two calls keep Home's order.
    expect(live({ ...burden, tier: 'today', persistenceArm: true }, thenVomited).said.map((f) => f.type)).toEqual(['symptom_burden', 'intake_decline']);
  });
  it('one with no words is reported, and the others said', () => {
    expect(live(unknown)).toEqual({ said: [], unsaid: true });
    expect(live(unknown, weight, chronic)).toEqual({ said: [weight, chronic], unsaid: true });
  });
  it('a request for a second weigh-in is no warning: not said, and holding nothing back (CUL-3463)', () => {
    const recheck = { type: 'weight_recheck', priorityClass: 'insight', latestDay: '2026-11-14' };
    expect(live(recheck)).toEqual({ said: [], unsaid: false });
    expect(live(recheck, weight, chronic)).toEqual({ said: [weight, chronic], unsaid: false });
  });
  it('a photo whose call could not be read is still said, as a call today and never now (CUL-3537)', () => {
    const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'stool', flags: ['blood'], tier: 'someday', mostRecentFlaggedIso: '2026-12-27T12:00:00Z', flaggedIncidentCount: 1, windowDays: 14 };
    const { findings, unreadable } = readEntries(set(photo), NOW);
    const { said, unsaid } = liveWarnings(findings, NOW);
    expect([unreadable, unsaid, said.length]).toEqual([true, false, 1]);
    expect(warningWords(said[0].finding, null, NOW)?.spoken).toMatch(/^Warning\. .*Possible blood in a stool photo\. Call your vet today\.$/);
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

describe('the gap warnings', () => {
  const server = { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', recentGapsHours: [144, 72, 48, 24] };
  const says = (phone: string | null, ...findings: object[]) => gapWarnings(phone, set(...findings)).map((g) => g.words.headline);
  it('this phone’s sentence for vomiting, once, and it opens the vomits', () => {
    expect(gapWarnings('Gaps.', set(server))).toEqual([{
      sign: 'vomit',
      words: { above: [], headline: 'Gaps.', rest: [], below: [], spoken: 'Warning. Gaps.' },
      door: { request: { filter: { kind: 'type', type: 'vomit' }, window: { kind: 'all' } }, hint: 'Opens the vomits' },
    }]);
  });
  it('the server’s about another sign is said beside it, and opens its own', () => {
    const both = gapWarnings('Gaps.', set({ ...server, symptomType: 'diarrhea' }));
    expect(both.map((g) => g.sign)).toEqual(['vomit', 'diarrhea']);
    expect(both[1].words.headline).toMatch(/^Gaps between loose stool episodes are getting shorter/);
    expect(both[1].door.request.filter).toEqual({ kind: 'type', type: 'diarrhea' });
  });
  it('the server’s when the phone has none, from its hours and never its stored sentence, and it is still reported unsaid', () => {
    expect(says(null, chronic, server)).toEqual(['Gaps between vomiting episodes are getting shorter — 6 days, then 3, then 2, then 1.']);
    expect(live(chronic, server)).toEqual({ said: [chronic], unsaid: true });
  });
  it('hours that cannot be read are left out, and the warning is not', () => {
    for (const hours of ['x', [], [null, 3], undefined]) expect(says(null, { ...server, recentGapsHours: hours })).toEqual(['Gaps between vomiting episodes are getting shorter.']);
  });
  it('none, or an entry that is nothing, says nothing', () => {
    expect(says(null, chronic)).toEqual([]);
    expect(gapWarnings(null, [null as unknown as CachedFinding])).toEqual([]);
  });
});
