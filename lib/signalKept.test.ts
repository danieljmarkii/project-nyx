// What `keepAnswer` asks of two answers about one pet's Signal (CUL-3465, CUL-3471, CUL-3501). How it
// uses them: `lib/signal.test.ts` and, over the server's own save rule, `lib/signalServerOrder.test.ts`.
import type { CachedFinding, SignalCacheRow } from './signal';
import { warningCardKey } from './sameDecline';
import { raises } from './signalEntry';
import { cardOpenedBy, compareStarts, holdsWarning, rowAsk, startsAhead, withWarningsBeside } from './signalKept';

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
    withWarningsBeside(row(ours.map((f, i) => entry(f, i, 'ours')), { findingsUnreadable: true }), row(kept.map((f, i) => entry(f, i, 'kept'))), true, NOW);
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
    expect(withWarningsBeside(ours, row([entry(correlation), entry(stoodDown), entry(improving), entry(fall)]), true, NOW)).toBe(ours);
    expect(cards(beside([stoodDown, improving, correlation], [chronic]))).toEqual([['kept', 'symptom_chronicity'], ['ours', 'food_symptom_correlation']]);
    expect(beside([fall], [rise]).findings.map((f) => f.finding)).toEqual([rise]);
  });

  const said = (tier: string, hoursAgo: number, flags = ['blood']) => ({ ...photo, tier, flags, tierIso: iso(-hoursAgo), tierReadIso: iso(-hoursAgo) });
  const fed = { ...refusal, species: 'cat', lastGoodMealIso: iso(-2) };
  const unfed = { ...fed, lastGoodMealIso: iso(-30), noGoodMeal24h: true };

  it.each<[string, 'later' | 'either', object, object, string[]]>([
    ['two photos, in a row that lost nothing: both stay', 'later', { ...photo, flags: ['foreign_material'] }, said('call_now', 1), ['ours', 'other']],
    ['a damaged row’s readable card stands: the newer count', 'later', { ...chronic, episodeCount: 5 }, { ...chronic, episodeCount: 6 }, ['ours']],
    ['and the good meal it knew of', 'later', fed, unfed, ['ours']],
    ['a rise takes the place of the fall', 'later', fall, rise, ['other']],
    ['neither known newer: the one that asks sooner', 'either', watched, chronic, ['other']],
    ['the same, the other way round', 'either', unfed, fed, ['ours']],
    ['a photo whose call was lost, and one that says call now: one goes over to a dated line, the other never does', 'later', said('call_today', 1), said('call_now', 1), ['ours', 'other']],
    ['a photo whose flags were lost', 'later', { ...photo, flags: [] }, photo, ['other']],
    ['a photo that lost one of two', 'later', photo, { ...photo, flags: ['blood', 'foreign_material'] }, ['other']],
    ['a photo that names more', 'later', { ...photo, flags: ['blood', 'foreign_material'] }, photo, ['ours']],
    ['today’s call now, over one from days ago', 'later', said('call_now', 2), said('call_now', 120), ['ours']],
    ['today’s call now that lost its flag: an older call never stands in for it', 'later', said('call_now', 2, []), said('call_now', 120), ['ours', 'other']],
    ['today’s call today, beside a call now from days ago', 'later', said('call_today', 2), said('call_now', 120), ['ours', 'other']],
    ['a call now with no read time is never dated, so a dated one never stands in for it', 'later', said('call_now', 2), { ...said('call_now', 5), tierReadIso: undefined }, ['other']],
    ['today’s photo with no call to read, over a call now from days ago', 'later', { ...photo, mostRecentFlaggedIso: iso(-2), flaggedIncidentCount: 2 }, said('call_now', 120), ['ours', 'other']],
    ['one call now, with a later call today in the newer card', 'later', { ...said('call_now', 120, []), laterCallTodayIso: iso(-2) }, said('call_now', 120), ['ours', 'other']],
    ['a call today said since, which lifts the banner', 'later', { ...said('call_now', 120, []), callTodaySaidIso: iso(-2) }, { ...said('call_now', 120), callTodaySaidIso: iso(-50) }, ['ours', 'other']],
    ['a newer photo in the newer card, which lost its flag', 'later', { ...said('call_now', 120, []), mostRecentFlaggedIso: iso(-1) }, said('call_now', 120), ['ours', 'other']],
    ['one more photo in the newer card, which lost its flag', 'later', { ...said('call_now', 2, []), flaggedIncidentCount: 2 }, said('call_now', 2), ['ours', 'other']],
    ['two photos that each name a flag the other does not', 'later', said('call_now', 2), { ...photo, flags: ['foreign_material'] }, ['ours', 'other']],
  ])('a card both hold: %s', (_name, order, ours, theirs, whose) => {
    const [mine, other] = [row([entry(ours, 0, 'ours')], { findingsUnreadable: true }), row([entry(theirs, 0, 'other')])];
    const both = withWarningsBeside(mine, other, order === 'later', NOW);
    // Each is one row's own card, word for word.
    expect(both.findings.map((f) => f.text).sort()).toEqual([...whose].sort());
    for (const f of both.findings) expect(f.finding).toEqual(f.text === 'ours' ? ours : theirs);
    // Read again, it changes nothing.
    expect(withWarningsBeside(mine, both, order === 'later', NOW).findings.map((f) => f.text).sort()).toEqual([...whose].sort());
  });
});

describe('a card put beside a row keeps the start of the build that said it', () => {
  const build = (hours: number, finding: object) => row([entry(finding, 0, `at ${hours}`)], { generatedAt: iso(hours) });
  const damaged = row([entry(burden, 0, 'ours')], { findingsUnreadable: true });
  const cat = { ...refusal, species: 'cat' };
  it.each<[string, object, object]>([
    ['the newer count, though it asks the same', { ...chronic, episodeCount: 3 }, { ...chronic, episodeCount: 6 }],
    ['the good meal the newer build knew of', { ...cat, noGoodMeal24h: true, lastGoodMealIso: iso(-30) }, cat],
  ])('so the later of two older builds stands, whichever landed first: %s', (_name, first, second) => {
    const [a, b] = [build(-3, first), build(-2, second)];
    for (const [x, y] of [[a, b], [b, a]]) {
      const both = withWarningsBeside(withWarningsBeside(damaged, x, true, NOW), y, true, NOW);
      expect(both.findings.map((f) => f.text).sort()).toEqual(['at -2', 'ours']);
      expect(both.findings.find((f) => f.text === 'at -2')).toMatchObject({ builtAt: iso(-2), finding: second });
    }
  });

  it('and one dated ahead of the clock is not taken for the later one: at the same ask, the higher count stands', () => {
    const [real, ahead] = [build(-1, { ...chronic, episodeCount: 9 }), build(0.1, { ...chronic, episodeCount: 3 })];
    for (const [x, y] of [[real, ahead], [ahead, real]]) {
      expect(withWarningsBeside(withWarningsBeside(damaged, x, true, NOW), y, true, NOW).findings.map((f) => f.text).sort()).toEqual(['at -1', 'ours']);
    }
  });

  // A slow phone clock makes every fresh build look dated ahead, so being ahead decides nothing: what
  // the two cards say does (adversarial read of 153b1fcc9).
  describe('with no order and the same ask', () => {
    const floor = { ...refusal, trigger: 'sustained_refusal' };
    const ate = (r: object) => ({ ...floor, sustainedRefusal: { meals: 7, refused: 3, picked: 4, refusedRun: 0, ...r } });
    const vomited = (v: object) => ({ ...refusal, trigger: 'refused_then_vomited', refusedThenVomited: { episodeCount: 1, dayCount: 1, ...v } });
    const itch = (w: object) => ({ type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft', currentCount: 3, currentDays: 2, priorCount: 2, priorDays: 2, ...w });
    const loss = (kg: number) => ({ type: 'weight_loss', priorityClass: 'safety', latest: { kg }, highBefore: { kg: 6 } });
    const said = (first: object, second: object, firstAt: number, secondAt: number) => {
      const [a, b] = [build(firstAt, first), build(secondAt, second)];
      return [withWarningsBeside(a, b, false, NOW), withWarningsBeside(b, a, false, NOW)].map((r) => r.findings.map((f) => f.finding));
    };

    /** A detail that makes a card worse, the card without it, and a count that makes that one worse (CUL-3594). */
    const trial = (t: object) => ({ ...rise, pooledTrialCount: 5, pooledBaselineCount: 2, long: { trial: 3, baseline: 1 }, ...t });
    const bands = (total: number, each: number) => ({ ...rise, pooledTrialCount: total, pooledBaselineCount: 1, rapid: { trial: each, baseline: 0 }, mid: { trial: each, baseline: 0 }, long: { trial: each, baseline: 1 } });
    const run = { ...burden, persistenceArm: true, runDays: 3, daysSinceRunEnd: 0 };
    const visit = (on: string) => ({ careState: { state: 'raised', bookedVisit: { on, appointmentId: 'a', passed: false } } });
    const weighed = (w: object) => ({ ...loss(5), ...w });
    const details: [string, object, object, object][] = [
      ['a refused meal before it, in the trial', trial({ longAfterRefusal: { trial: 2, baseline: 0 } }), trial({}), { pooledTrialCount: 9 }],
      ['a refused meal before it, before the trial', trial({ longAfterRefusal: { trial: 0, baseline: 1 } }), trial({}), { pooledTrialCount: 9 }],
      ['more of the vomits hours after eating', trial({}), trial({ long: { trial: 1, baseline: 1 } }), { pooledTrialCount: 9 }],
      ['more of them soon after eating', trial({ rapid: { trial: 3, baseline: 0 } }), trial({ rapid: { trial: 1, baseline: 0 } }), { pooledTrialCount: 9 }],
      ['more of them in between', trial({ mid: { trial: 3, baseline: 0 } }), trial({ mid: { trial: 1, baseline: 0 } }), { pooledTrialCount: 9 }],
      ['going on since an earlier month', { ...chronic, firstOnsetIso: iso(-1500) }, { ...chronic, firstOnsetIso: iso(-800) }, { episodeCount: 9 }],
      ['more of it lately', { ...chronic, compare: { recentCount: 6 } }, { ...chronic, compare: { recentCount: 3 } }, { episodeCount: 9 }],
      ['back after the vet knew', { ...chronic, careState: { state: 'raised_again' } }, { ...chronic, careState: { state: 'raised' } }, { episodeCount: 9 }],
      ['a rise that is back after the vet knew', itch({ careState: { state: 'raised_again' } }), itch({ careState: { state: 'raised' } }), { currentCount: 9 }],
      ['asking since later', { ...chronic, askSinceIso: iso(-2) }, { ...chronic, askSinceIso: iso(-90) }, { episodeCount: 9 }],
      ['a run that ended later', run, { ...run, daysSinceRunEnd: 2 }, { count: 9 }],
      ['days in a row, over a count', run, { ...run, persistenceArm: false }, { count: 9 }],
      ['refused over more days', ate({ days: 4 }), ate({ days: 2 }), { daysBelowBaseline: 9 }],
      ['refused over more hours', ate({ windowHours: 72 }), ate({ windowHours: 30 }), { daysBelowBaseline: 9 }],
      ['vomiting after refusals since earlier', vomited({ firstLocalDay: '2026-12-01' }), vomited({ firstLocalDay: '2026-12-20' }), { daysBelowBaseline: 9 }],
      ['refused the last ones, all she refused', ate({ meals: 6, refused: 3, picked: 3, refusedRun: 3 }), ate({ meals: 7, refused: 3, picked: 3, refusedRun: 2 }), { daysBelowBaseline: 9 }],
      ['a lower weight', loss(4.5), { ...loss(4.5), latest: { kg: 5 }, highBefore: { kg: 6.6 } }, { highBefore: { kg: 9 } }],
      ['asking since a day no stamp says', chronic, { ...chronic, askSinceIso: iso(-90) }, { episodeCount: 9 }],
      ['the week before, which a partly read record does not say', itch({}), itch({ countIsFloor: true, currentCount: 2 }), { currentCount: 9, priorCount: 0 }],
    ];
    /** Said differently, and no worse for it: enough to keep the newer card, never to keep the older one. */
    const back = (backLine: string) => ({ ...chronic, careState: { state: 'raised_again', backLine } });
    const knows = (text: string, state = 'with_vet') => ({ ...chronic, careState: { state, text } });
    const context = (text: string) => ({ ...chronic, careContext: [{ kind: 'visit', text }] });
    const wordings: [string, object, object, object][] = [
      ['a later reading typed in long after', weighed({ latestEnteredDay: '2026-12-28' }), weighed({}), { latest: { kg: 4 } }],
      ['an earlier one typed in long after', weighed({ highBeforeEnteredDay: '2026-08-01' }), weighed({}), { latest: { kg: 4 } }],
      ['weigh again this week', weighed({ latest: { kg: 5, confirmed: false } }), weighed({}), { latest: { kg: 4 } }],
      ['past the weight plan', weighed({ planned: true }), weighed({}), { latest: { kg: 4 } }],
      ['a gap down from a longer one', { ...gap, latestGapHours: 20, recentGapsHours: [150, 40, 20] }, { ...gap, latestGapHours: 20, recentGapsHours: [90, 40, 20] }, { latestGapHours: 9 }],
      ['a visit booked no longer', chronic, { ...chronic, ...visit('2027-01-04') }, { episodeCount: 9 }],
      ['why it came back', back('Back because of lethargy.'), back('Back because it comes more often.'), { episodeCount: 9 }],
      ['a row the vet knows about, with a new count', knows('Since December 1: 6 episodes.'), knows('Since December 1: 2 episodes.'), { episodeCount: 9 }],
      ['a recheck on another day', knows('Recheck on January 4.', 'recheck_booked'), knows('Recheck on January 9.', 'recheck_booked'), { episodeCount: 9 }],
      ['what it was counted beside', context('Since the visit: 5.'), context('Since the visit: 4.'), { episodeCount: 9 }],
      ['which visit is booked', { ...chronic, ...visit('2027-01-02') }, { ...chronic, ...visit('2027-01-04') }, { episodeCount: 9 }],
      ['which food was turned down', { ...refusal, refusedFoodLabel: 'Salmon' }, { ...refusal, refusedFoodLabel: 'Duck' }, { daysBelowBaseline: 9 }],
      ['the gaps between', { ...gap, latestGapHours: 20, recentGapsHours: [90, 60, 20] }, { ...gap, latestGapHours: 20, recentGapsHours: [90, 40, 20] }, { latestGapHours: 9 }],
    ];

    it.each(wordings)('said the other way, the newer card stands as it did: %s', (_name, one, two) => {
      for (const [newer, older] of [[one, two], [two, one]]) expect(said(newer, older, 0.1, -1)).toEqual([[newer], [newer]]);
    });

    describe('two cats’ cards whose calls will come at different hours', () => {
      const cat = (days: number, ateHoursAgo: number, more: object = {}) => ({ ...refusal, species: 'cat', daysBelowBaseline: days, lastGoodMealIso: iso(-ateHoursAgo), ...more });
      const thenVomited = { refusedThenVomited: { episodeCount: 3, dayCount: 2, windowMinutes: 30, firstLocalDay: '2026-12-20' } };
      it.each<[string, object, object, 'newer' | 'older']>([
        ['the older call is sooner and it is worse about the meals, whatever else the newer says', cat(2, 2, { askSinceIso: iso(-1) }), cat(3, 23, { askSinceIso: iso(-50) }), 'older'],
        ['the newer call is sooner, over a higher count', cat(2, 23), cat(3, 2), 'newer'],
        ['the newer build knows of a good meal, and says the same', cat(2, 2), cat(2, 23), 'newer'],
        ['the newer says more of the meals', cat(3, 2, thenVomited), cat(2, 3), 'newer'],
        ['each is worse about the meals in its own way', cat(2, 2, thenVomited), cat(3, 3), 'newer'],
        ['the older call is sooner, over meals the same but for the hours they are counted in', cat(2, 2, { sustainedRefusal: { windowHours: 30, days: 2 } }), cat(2, 23, { sustainedRefusal: { windowHours: 72, days: 3 } }), 'newer'],
        ['a dog has no such hour', { ...cat(2, 23), species: 'dog' }, { ...cat(3, 2), species: 'dog' }, 'older'],
      ])('%s', (_name, newer, older, whose) => {
        const stands = whose === 'newer' ? newer : older;
        for (const [newerAt, olderAt] of [[0.2, 0.1], [0.1, -1]]) expect(said(newer, older, newerAt, olderAt)).toEqual([[stands], [stands]]);
      });
    });

    it('a partly read count is "at least": more than the same count, and less than a higher one', () => {
      const [partly, whole] = [{ ...burden, count: 5, countIsFloor: true }, { ...burden, count: 5 }];
      expect(said(partly, whole, -1, 0.1)).toEqual([[partly], [partly]]);
      expect(said(partly, { ...whole, count: 6 }, 0.1, -1)).toEqual([[{ ...whole, count: 6 }], [{ ...whole, count: 6 }]]);
    });

    it.each([...details, ...wordings])('a newer card worse or different only in a detail is not hidden by an older one with the higher count: %s', (_name, newer, older, higher) => {
      const louder = { ...older, ...higher };
      // Under a slow phone clock both look dated ahead; the later start is still the newer build.
      for (const [newerAt, olderAt] of [[0.2, 0.1], [0.1, -1]]) expect(said(newer, louder, newerAt, olderAt)).toEqual([[newer], [newer]]);
      // Its order known, the later build stands whole, whatever the other says, as it always did.
      const known = (a: object, b: object) => withWarningsBeside(row([entry(a)], { findingsUnreadable: true }), row([entry(b)], { generatedAt: iso(-1) }), true, NOW).findings.map((f) => f.finding);
      expect([known(newer, louder), known(louder, newer)]).toEqual([[newer], [louder]]);
    });

    it('a refused meal the line would not say is not one: the count over the long row', () => {
      const [unsaid, more] = [trial({ long: { trial: 0, baseline: 0 }, longAfterRefusal: { trial: 2, baseline: 2 } }), trial({ long: { trial: 0, baseline: 0 }, pooledTrialCount: 9 })];
      expect(said(unsaid, more, 0.1, -1)).toEqual([[more], [more]]);
    });

    it.each<[string, object, object]>([
      ['more episodes', { ...chronic, episodeCount: 9 }, { ...chronic, episodeCount: 3 }],
      ['across more weeks', { ...chronic, episodeCount: 6, episodeWeeks: 6 }, { ...chronic, episodeCount: 6, episodeWeeks: 3 }],
      ['a cough and vomiting together', { ...chronic, coughVomitAdjacent: true }, chronic],
      ['a more recent one', { ...chronic, daysSinceLastEpisode: 0 }, { ...chronic, daysSinceLastEpisode: 5 }],
      ['more days of it', { ...refusal, daysBelowBaseline: 3 }, { ...refusal, daysBelowBaseline: 1 }],
      ['more meals refused', ate({ refused: 5 }), ate({})],
      ['more refused, of as great a share', ate({ meals: 14, refused: 6 }), ate({})],
      ['across more weeks, on a cache with the older field', { ...chronic, activeWeeks: 6 }, { ...chronic, activeWeeks: 3 }],
      ['a greater share refused', ate({ meals: 4 }), ate({})],
      ['the last ones refused in a row', ate({ refusedRun: 3 }), ate({})],
      ['more picked at, with none refused outright', ate({ refused: 0, picked: 6 }), ate({ refused: 0 })],
      ['more vomits after a refusal', vomited({ episodeCount: 3 }), vomited({})],
      ['on more days after it', vomited({ dayCount: 2 }), vomited({})],
      ['a higher count', { ...burden, count: 6 }, { ...burden, count: 3 }],
      ['on more days', { ...burden, days: 4 }, { ...burden, days: 2 }],
      ['a longer run', { ...burden, runDays: 3 }, { ...burden, runDays: 2 }],
      ['a higher week', itch({ currentCount: 5 }), itch({})],
      ['on more days of the week', itch({ currentDays: 4 }), itch({})],
      ['a week that began from fewer', itch({ priorCount: 0 }), itch({})],
      ['and from fewer days', itch({ priorDays: 1 }), itch({})],
      ['the bigger drop in weight', loss(4.6), loss(5.5)],
      ['more vomiting in the trial', { ...rise, pooledTrialCount: 7 }, { ...rise, pooledTrialCount: 4 }],
      ['the same in the trial, from less before it', { ...rise, pooledTrialCount: 7, pooledBaselineCount: 1 }, { ...rise, pooledTrialCount: 7, pooledBaselineCount: 6 }],
      ['more vomiting in every part of the trial’s day', bands(9, 3), bands(3, 1)],
      ['a shorter gap', { ...gap, latestGapHours: 20 }, { ...gap, latestGapHours: 40 }],
      ...details.map(([name, more, less]): [string, object, object] => [name, more, less]),
    ])('the card that says more stands, whichever is ahead or first: %s', (_name, more, less) => {
      for (const [moreAt, lessAt] of [[0.1, -1], [-1, 0.1], [0, 0]]) expect(said(more, less, moreAt, lessAt)).toEqual([[more], [more]]);
    });

    it.each<[string, object, object]>([
      ['refused the last four, over a greater share of fewer meals', ate({ refused: 4, picked: 3, refusedRun: 4 }), ate({ meals: 4, refused: 3, picked: 1 })],
      ['more episodes, longer ago', { ...chronic, episodeCount: 6, daysSinceLastEpisode: 3 }, { ...chronic, episodeCount: 3, daysSinceLastEpisode: 0 }],
      ['a rise from almost none, over a higher count from many', { ...rise, pooledTrialCount: 6, pooledBaselineCount: 1 }, { ...rise, pooledTrialCount: 7, pooledBaselineCount: 6 }],
      ['the same words again', { ...chronic, firstOnsetIso: iso(-800) }, { ...chronic, firstOnsetIso: iso(-900) }],
    ])('each worse in its own way, or neither: the later build’s stands, on a slow phone too: %s', (_name, newer, older) => {
      expect(said(newer, older, 0.1, -1)).toEqual([[newer], [newer]]);
      expect(said(older, newer, 0.1, -1)).toEqual([[older], [older]]);
    });
  });
});

it('raises: safety and the two rises, and nothing calm', () => {
  expect([refusal, burden, rise, gap].every((f) => raises(entry(f)))).toBe(true);
  expect([correlation, stoodDown, improving, fall].some((f) => raises(entry(f)))).toBe(false);
});

// CUL-3606: the server saves one refusal a trigger, so two builds can each hold another food.
describe('two eating warnings of one trigger', () => {
  const turned = (food: string | null, more: object = {}) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel: food, lastGoodMealIso: iso(-3), ...more });
  const less = { ...refusal, species: 'cat', allRefused: false };
  const all = { ...less, allRefused: true };
  const pairs: [string, object, object][] = [
    ['two foods', turned('Salmon'), turned('Chicken')],
    ['two foods, one asking sooner', turned('Salmon'), turned('Chicken', { lastGoodMealIso: iso(-30) })],
    ['two foods, one whose call comes sooner', turned('Salmon'), turned('Chicken', { lastGoodMealIso: iso(-20) })],
    ['every meal refused, and eating less', all, less],
    ['a food, and one that names none', turned('Salmon'), turned(null)],
    ['a food, and one whose name cannot be read', turned('Salmon'), turned(7 as unknown as string)],
  ];
  const texts = (r: SignalCacheRow) => r.findings.map((f) => f.text).sort();
  it.each(pairs)('both stand, whichever row is whole, later or damaged: %s', (_name, one, two) => {
    for (const [a, b] of [[one, two], [two, one]]) for (const rowIsLater of [true, false]) for (const at of [-1, 0, 1 / 120, 1]) for (const lost of [true, undefined] as const) {
      const out = withWarningsBeside(row([entry(a, 0, 'a')], { findingsUnreadable: lost }), row([entry(b, 0, 'b')], { generatedAt: iso(at) }), rowIsLater, NOW);
      expect(texts(out)).toEqual(['a', 'b']);
      expect(out.findings.map((f) => f.rank)).toEqual([0, 1]);
    }
  });

  it.each<[string, object, object]>([
    ['capitals', turned('Salmon Feast'), turned('SALMON feast')],
    ['spaces', turned('Acme  Salmon '), turned(' Acme Salmon')],
    ['a fresher count', turned('Salmon', { ratedMealsConsidered: 9 }), turned('Salmon', { ratedMealsConsidered: 12 })],
    ['a later good meal', turned('Salmon', { lastGoodMealIso: iso(-30) }), turned('Salmon')],
    ['neither naming a food', turned(null), turned('  ')],
  ])('one food saved twice is one card: %s', (_name, one, two) => {
    for (const [a, b] of [[one, two], [two, one]]) for (const rowIsLater of [true, false]) {
      expect(withWarningsBeside(row([entry(a)]), row([entry(b)], { generatedAt: iso(-1) }), rowIsLater, NOW).findings).toHaveLength(1);
    }
  });

  it('a third build saying one of them again adds nothing', () => {
    const both = withWarningsBeside(row([entry(turned('Salmon'))]), row([entry(turned('Chicken'))], { generatedAt: iso(-1) }), true, NOW);
    expect(withWarningsBeside(both, row([entry(turned('chicken'))], { generatedAt: iso(-2) }), true, NOW)).toBe(both);
  });

  describe('the card a door opens', () => {
    const open = (key: string, ...cards: object[]) => cardOpenedBy(key, cards.map((f, i) => entry(f, i)), NOW)?.finding;
    it.each(pairs)('is the very one tapped: %s', (_name, one, two) => {
      for (const order of [[one, two], [two, one]]) for (const tapped of order) expect(open(warningCardKey(tapped as never), ...order)).toBe(tapped);
    });
    it('by a food whose name the router decodes once more', () => {
      const [off, chicken] = [turned('50%25 Off'), turned('Chicken', { lastGoodMealIso: iso(-30) })];
      expect(open(decodeURIComponent(warningCardKey(off as never)), off, chicken)).toBe(off);
      expect(open(warningCardKey(turned('100% Salmon') as never), turned('100% Salmon'), chicken)).toMatchObject({ refusedFoodLabel: '100% Salmon' });
    });
    it('once that food has left the row, is the warning still standing, the one asking soonest of two', () => {
      const [salmon, chicken, duck] = [turned('Salmon'), turned('Chicken'), turned('Duck', { lastGoodMealIso: iso(-30) })];
      const key = warningCardKey(salmon as never);
      expect(open(key, chicken)).toBe(chicken);
      expect(open(key, chicken, duck)).toBe(duck);
      // A link that names no food.
      expect(open('intake_decline:refused_normal_food', chicken, duck)).toBe(duck);
      expect(open(key, less, chronic, photo)).toBeUndefined();
      expect(open('intake_decline:refused_then_vomited', chicken)).toBeUndefined();
    });
  });
});
