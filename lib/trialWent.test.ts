// CUL-3618: which way a saved trial card went is one answer, asked by every reader, and a direction that was
// lost is never read as good news.
import type { CachedFinding, SignalCacheRow, SignalFinding, TrialResponseFinding } from './signal';
import { raises, readEntries } from './signalEntry';
import { holdsWarning, withWarningsBeside } from './signalKept';
import { isOtherTrialReassurance, type SignalTrialAnchor } from './signalTrialAnchor';
import { isFallingVomitPair, visibleFindings } from './signalVisible';
import { trialWent } from './trialNumbers';

const NOW = Date.UTC(2026, 11, 30, 12);
const trial = (over: Record<string, unknown> = {}): TrialResponseFinding =>
  ({
    type: 'trial_response', priorityClass: 'insight', trialDayNumber: 30, targetDurationDays: 56, trialLoggedDays: 28, baselineLoggedDays: 45, baselineWindowDays: 49,
    pooledTrialCount: 6, pooledBaselineCount: 2, rapid: { trial: 0, baseline: 0 }, mid: { trial: 0, baseline: 0 }, long: { trial: 0, baseline: 0 }, rapidWindowMinutes: 30, longGapHours: 6,
    treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: null, baseline: null }, comparisonDirection: 'more_during_trial', trialWindowDays: 30, ...over,
  }) as TrialResponseFinding;
const lost = (over: Record<string, unknown> = {}) => trial({ comparisonDirection: undefined, ...over });
const FALL = { pooledTrialCount: 1, pooledBaselineCount: 12 };
// 5 in 30 days against 10 in 49: fewer a day by the calendar, and the logged days that would settle it are gone.
const CANT_TELL = { pooledTrialCount: 5, pooledBaselineCount: 10, trialLoggedDays: null, baselineLoggedDays: null };

const entry = (finding: SignalFinding | TrialResponseFinding, rank = 0): CachedFinding => ({ rank, text: finding.type, finding: finding as SignalFinding });
const row = (findings: CachedFinding[], over: Partial<SignalCacheRow> = {}) =>
  ({ findings, generatedAt: new Date(NOW - 3_600_000).toISOString(), isBuilding: false, ...over }) as SignalCacheRow;
const itch = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'itch', tier: 'standard', episodeCount: 9, activeWeeks: 5, windowDays: 56 } as unknown as SignalFinding;
/** Another trial runs here now, so every card below counted one since replaced. */
const REPLACED: SignalTrialAnchor = { generatedAt: new Date(NOW).toISOString(), trial: { startDay: '2026-12-30' } as SignalTrialAnchor['trial'] };
const DAMAGE = [undefined, null, 'x', 7, {}, '', 'MORE_DURING_TRIAL'];

describe('a direction that can be read is the answer', () => {
  it('every reader of a whole card says what it said before, whatever the numbers beside it', () => {
    let seen = 0;
    for (const day of [5, 7, 30, 300]) for (const t of [0, 1, 6, 40]) for (const b of [0, 2, 12]) for (const logged of [7, 28, null]) {
      for (const comparisonDirection of ['more_during_trial', 'fewer_during_trial']) {
        const f = trial({ trialDayNumber: day, pooledTrialCount: t, pooledBaselineCount: b, trialLoggedDays: logged, comparisonDirection });
        const more = comparisonDirection === 'more_during_trial';
        expect(trialWent(f)).toBe(more ? 'rise' : 'fall');
        expect(isFallingVomitPair(f)).toBe(!more);
        expect(raises(entry(f))).toBe(more);
        expect(isOtherTrialReassurance(f, REPLACED)).toBe(!more);
        const beside = withWarningsBeside(row([entry(f)]), row([entry(itch)]), true, NOW).findings.map((x) => x.finding.type);
        expect(beside).toEqual(more ? ['symptom_chronicity', 'trial_response'] : ['symptom_chronicity']);
        seen += 1;
      }
    }
    expect(seen).toBe(288);
  });
});

describe('a direction that was lost', () => {
  it.each(DAMAGE)('saved as %p: the card’s own rates answer', (comparisonDirection) => {
    expect(trialWent(lost({ comparisonDirection }))).toBe('rise');
    expect(trialWent(lost({ comparisonDirection, ...FALL }))).toBe('fall');
    expect(trialWent(lost({ comparisonDirection, ...CANT_TELL }))).toBe('unknown');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['more episodes over a longer trial are fewer a day', { pooledTrialCount: 15, pooledBaselineCount: 12, trialDayNumber: 180, trialLoggedDays: 170 }, 'fall'],
    ['fewer episodes over a shorter trial are more a day', { pooledTrialCount: 4, pooledBaselineCount: 8, trialDayNumber: 10, trialLoggedDays: 10 }, 'rise'],
    // The engine compares by logged day: by the calendar this one fell.
    ['a rise in a trial logged on few days', { pooledTrialCount: 4, pooledBaselineCount: 10, trialLoggedDays: 8 }, 'rise'],
    ['one a day against one a day', { pooledTrialCount: 28, pooledBaselineCount: 45 }, 'unknown'],
    ['some over none', { pooledBaselineCount: 0, trialLoggedDays: null, baselineLoggedDays: null }, 'rise'],
    ['none in the trial', { pooledTrialCount: 0 }, 'fall'],
    ['a fall whatever days were logged', { ...FALL, trialLoggedDays: null, baselineLoggedDays: null }, 'fall'],
    ['a rise whatever days were logged', { pooledTrialCount: 20, pooledBaselineCount: 2, trialLoggedDays: null, baselineLoggedDays: null }, 'rise'],
    ['logged on more days than there were', { pooledTrialCount: 5, pooledBaselineCount: 10, trialLoggedDays: 400 }, 'unknown'],
    ['the length of the weeks before lost too', { ...FALL, baselineWindowDays: null, trialLoggedDays: null, baselineLoggedDays: null }, 'fall'],
    // The engine writes no fall over two windows logged unlike each other.
    ['nobody could tell, but the two windows were logged unlike each other', { ...CANT_TELL, densityComparable: false }, 'rise'],
    ['the same over a proven fall', { ...FALL, densityComparable: false }, 'fall'],
    ['a fall, its day lost too', { ...FALL, trialDayNumber: null }, 'fall'],
    ['a rise, its day lost too', { pooledTrialCount: 20, pooledBaselineCount: 5, trialDayNumber: null }, 'rise'],
    ['its day lost and its logged days too, read by its length', { pooledTrialCount: 20, pooledBaselineCount: 5, trialDayNumber: null, trialLoggedDays: null }, 'rise'],
    ['its day and its length lost', { pooledTrialCount: 20, pooledBaselineCount: 5, trialDayNumber: null, trialWindowDays: null }, 'rise'],
    ['its day and both logged counts lost', { ...CANT_TELL, trialDayNumber: null }, 'unknown'],
    ['its day lost, over two windows logged unlike each other', { ...CANT_TELL, trialDayNumber: null, densityComparable: false }, 'rise'],
    ['a count lost, over two windows logged unlike each other', { pooledTrialCount: null, densityComparable: false }, 'rise'],
    ['a count lost', { pooledTrialCount: null }, 'unknown'],
    // The engine never compares over fewer than 7 logged days, so a 1 is damage and proves nothing.
    ['a rise with too few days logged before', { baselineLoggedDays: 1 }, 'unknown'],
    ['a fall whose day is under the floor', { ...FALL, trialDayNumber: 3 }, 'fall'],
    ['a rise whose weeks before are under the floor', { baselineWindowDays: 1 }, 'rise'],
    ['a trial logged on more days than its one length', { pooledTrialCount: 5, pooledBaselineCount: 10, trialDayNumber: 10, trialWindowDays: 10 }, 'unknown'],
    ['a fall with too few days logged in the trial', { pooledTrialCount: 5, pooledBaselineCount: 10, trialLoggedDays: 1 }, 'unknown'],
  ])('%s', (_name, over, went) => {
    expect(trialWent(lost(over))).toBe(went);
  });

  // The second look: a day of 3, or 3 days before, made a fall a rise and a rise a fall.
  it('is never answered against the engine, whatever any two of its days are damaged to', () => {
    const DAYS = ['trialDayNumber', 'trialWindowDays', 'baselineWindowDays', 'trialLoggedDays', 'baselineLoggedDays'];
    const BAD = [null, 'x', 0, 1, 3, 6, 1e12];
    const wrong: string[] = [];
    let [seen, told] = [0, 0];
    for (const day of [7, 14, 30, 120]) for (const t of [1, 4, 9, 40]) for (const b of [1, 8, 30]) {
      for (const during of new Set([7, Math.ceil(day / 2), day])) for (const before of [7, 25, 49]) {
        if (during < 7 || t / during === b / before) continue;
        const truth = t / during > b / before ? 'rise' : 'fall';
        const whole = { trialDayNumber: day, trialWindowDays: day, pooledTrialCount: t, pooledBaselineCount: b, trialLoggedDays: during, baselineLoggedDays: before };
        if (trialWent(lost(whole)) !== truth) wrong.push(JSON.stringify(whole));
        for (const [i, one] of DAYS.entries()) for (const two of DAYS.slice(i)) for (const v of BAD) for (const w of BAD) {
          const went = trialWent(lost({ ...whole, [one]: v, [two]: w }));
          seen += 1;
          if (went === truth) told += 1;
          else if (went !== 'unknown') wrong.push(JSON.stringify({ ...whole, [one]: v, [two]: w, went }));
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(seen).toBeGreaterThan(200_000);
    expect(told / seen).toBeGreaterThan(0.5);
  });
});

describe('what each reader does with it', () => {
  const [ROSE, FELL, UNSURE] = [lost(), lost(FALL), lost(CANT_TELL)];

  it('beside a pet that is not eating, only a known rise is drawn', () => {
    expect([ROSE, FELL, UNSURE].map((f) => visibleFindings([entry(f)], true, NOW).length)).toEqual([1, 0, 0]);
    expect([ROSE, FELL, UNSURE].map((f) => visibleFindings([entry(f)], false, NOW).length)).toEqual([1, 1, 1]);
  });

  it('nor is anything but a rise drawn from a list that lost something, or from another trial’s days', () => {
    expect([ROSE, FELL, UNSURE].map((f) => readEntries([entry(f), null], NOW).findings.length)).toEqual([1, 0, 0]);
    expect([ROSE, FELL, UNSURE].map((f) => visibleFindings([entry(f)], false, NOW, REPLACED).length)).toEqual([1, 0, 0]);
  });

  it('only a known rise is a warning to carry between two saved Signals, and only a known rise is kept beside one it did not see', () => {
    expect([ROSE, FELL, UNSURE].map((f) => holdsWarning(row([entry(f)])))).toEqual([true, false, false]);
    const carried = [ROSE, FELL, UNSURE].map((f) => withWarningsBeside(row([entry(itch)]), row([entry(f)]), true, NOW).findings.length);
    expect(carried).toEqual([2, 1, 1]);
    const kept = [ROSE, FELL, UNSURE].map((f) => withWarningsBeside(row([entry(f)]), row([entry(itch)]), true, NOW).findings.length);
    expect(kept).toEqual([2, 1, 1]);
  });

  // The adversarial pass: called a warning, one that may be a fall stood in for a rise that was read whole.
  it('one nobody can tell never takes the place of a known rise, whichever build is later', () => {
    const rose = trial();
    for (const [mine, theirs] of [[UNSURE, rose], [rose, UNSURE]]) for (const rowIsLater of [true, false]) for (const hours of [1, 5]) {
      const other = row([entry(theirs)], { generatedAt: new Date(NOW - hours * 3_600_000).toISOString() });
      expect(withWarningsBeside(row([entry(itch), entry(mine, 1)]), other, rowIsLater, NOW).findings.map((f) => f.finding)).toEqual([itch, rose]);
    }
  });
});
