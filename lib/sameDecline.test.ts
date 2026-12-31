import { findingIdentity } from './findingIdentity';
import { sameSavedDecline, sameWarning, warningCardKey } from './sameDecline';
import type { IntakeDeclineFinding, SignalFinding } from './signal';

const decline = (over: object): IntakeDeclineFinding => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', refusedFoodLabel: null, ...over } as IntakeDeclineFinding);
const triggers = ['refused_normal_food', 'consecutive_low', 'sustained_refusal', 'refused_then_vomited', undefined];
const labels: unknown[] = ['Salmon', ' SALMON ', 'Acme Salmon', 'Acme  salmon', 'Chicken', '', null, undefined, 7];
const all = triggers.flatMap((trigger) => labels.flatMap((refusedFoodLabel) => [true, false, undefined].map((allRefused) => decline({ trigger, refusedFoodLabel, allRefused }))));

describe('two saved declines', () => {
  it.each<[string, object, object, boolean]>([
    ['two foods', { refusedFoodLabel: 'Salmon' }, { refusedFoodLabel: 'Chicken' }, false],
    ['one food typed two ways', { refusedFoodLabel: ' Acme  SALMON' }, { refusedFoodLabel: 'acme salmon' }, true],
    ['a food only one names', { refusedFoodLabel: 'Salmon' }, { refusedFoodLabel: null }, false],
    ['neither names a food', { refusedFoodLabel: null }, { refusedFoodLabel: ' ' }, true],
    ['two triggers', { refusedFoodLabel: 'Salmon' }, { trigger: 'consecutive_low' }, false],
    ['every meal refused, and less eaten', { trigger: 'consecutive_low', allRefused: true }, { trigger: 'consecutive_low' }, false],
    ['a floor, whose food says nothing', { trigger: 'sustained_refusal', refusedFoodLabel: 'Salmon' }, { trigger: 'sustained_refusal' }, true],
  ])('%s', (_name, a, b, one) => {
    expect(sameSavedDecline(decline(a), decline(b))).toBe(one);
  });

  it('over every pair: the same either way round, and two doors are one exactly when the warnings are', () => {
    for (const a of all) for (const b of all) {
      const one = sameWarning(a, b);
      expect(sameWarning(b, a)).toBe(one);
      expect(sameSavedDecline(a, b)).toBe(one);
      expect(warningCardKey(a) === warningCardKey(b)).toBe(one);
      if (one) expect(findingIdentity(a)).toBe(findingIdentity(b));
    }
  });
});

it('any other finding goes by its identity alone', () => {
  const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 3 } as unknown as SignalFinding;
  expect(sameWarning(chronic, { ...chronic, episodeCount: 9 } as SignalFinding)).toBe(true);
  expect(sameWarning(chronic, decline({}))).toBe(false);
  expect(warningCardKey(chronic)).toBe(findingIdentity(chronic));
});
