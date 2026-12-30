// CUL-1414: the weight warning's words, whole and with each field missing.
import type { WeightLossFinding, WeightRecheckFinding } from './signal';
import { signalHomeLine } from './signalHomeLine';
import { WEIGHT_DROP_UNREAD, weightAsk, weightDetail, weightHeadline, weightRecheckDetail } from './weightFinding';

// Nyx's stored finding on 2026-12-29, with the day June's weight was typed in.
const NYX: WeightLossFinding = {
  type: 'weight_loss',
  priorityClass: 'safety',
  tier: 'firm',
  latest: { kg: 3.69, source: 'home_scale', confirmed: true },
  highBefore: { kg: 4.4, source: 'home_scale', confirmed: false },
  latestDay: '2026-11-14',
  highBeforeDay: '2026-06-15',
  highBeforeEnteredDay: '2026-10-09',
  planned: false,
};

it('Nyx’s row, word for word', () => {
  expect(signalHomeLine(NYX)).toEqual({
    eyebrow: 'Weight',
    headline: 'Weighed 8.1 lb on Nov 14, 2026, down from 9.7 lb on Jun 15, 2026',
    count: 'Both on a home scale. The earlier one was a single reading, typed in on Oct 9, 2026',
    ask: 'worth booking a vet visit',
  });
});

it('no percentage and no kilograms, on any form', () => {
  for (const f of [NYX, { ...NYX, tier: 'soft' as const }, { ...NYX, planned: true }]) {
    expect(JSON.stringify(signalHomeLine(f))).not.toMatch(/%|percent|\bkg\b/i);
  }
});

it('firm books, soft raises, and a tier that cannot be read asks at the louder', () => {
  expect(weightAsk(NYX)).toBe('worth booking a vet visit');
  expect(weightAsk({ ...NYX, tier: 'soft' })).toBe('worth raising with your vet');
  expect(weightAsk({ ...NYX, tier: undefined })).toBe('worth booking a vet visit');
  expect(weightAsk({ ...NYX, tier: 'someday' as never })).toBe('worth booking a vet visit');
});

it('one latest reading asks for another weigh-in, beside the vet ask and never in place of it', () => {
  for (const tier of ['soft', 'firm'] as const) {
    const l = signalHomeLine({ ...NYX, tier, latest: { kg: 3.69, source: 'home_scale', confirmed: false } });
    expect(l?.count).toContain('Weigh again this week');
    expect(l?.count).not.toMatch(/so far/);
    expect(l?.ask).toMatch(/vet/);
  }
  expect(weightDetail(NYX)).not.toMatch(/weigh again/i);
});

it('two places are each named with their day', () => {
  expect(weightDetail({ ...NYX, latest: { kg: 3.69, source: 'clinic', confirmed: true }, highBefore: { kg: 4.4, source: 'home_scale', confirmed: true }, highBeforeEnteredDay: undefined }))
    .toBe('The later one at the vet, the earlier one on a home scale');
});

describe('a finding with a part missing still warns (acceptance 6)', () => {
  const paths = ['tier', 'latest', 'highBefore', 'latestDay', 'highBeforeDay', 'highBeforeEnteredDay', 'planned'] as const;
  it.each(paths)('without %s, or with it unreadable', (key) => {
    for (const bad of [undefined, null, 'x', 7, {}]) {
      const l = signalHomeLine({ ...NYX, [key]: bad } as WeightLossFinding);
      expect(l?.headline).toMatch(/^(Weighed 8\.1 lb|A drop in weight)/);
      expect(l?.ask).toMatch(/vet/);
      expect(JSON.stringify(l)).not.toMatch(/undefined|null lb|NaN|Invalid/);
    }
  });
  it('with nothing but its type', () => {
    expect(signalHomeLine({ type: 'weight_loss', priorityClass: 'safety' })).toEqual({
      eyebrow: 'Weight', headline: WEIGHT_DROP_UNREAD, count: null, ask: 'worth booking a vet visit',
    });
  });
  it('two weights that print the same never read as no drop', () => {
    expect(weightHeadline({ ...NYX, latest: { kg: 0.285 }, highBefore: { kg: 0.29 } })).toBe(WEIGHT_DROP_UNREAD);
  });
});

describe('the request for a second weigh-in (CUL-3463)', () => {
  const ONCE: WeightRecheckFinding = {
    type: 'weight_recheck', priorityClass: 'insight', loneLow: true,
    latest: { kg: 4.037, source: 'home_scale', confirmed: false },
    highBefore: { kg: 4.491, source: 'home_scale', confirmed: true },
    latestDay: '2026-09-20', highBeforeDay: '2026-08-04',
  };
  it('W5’s row, word for word, with no vet ask', () => {
    expect(signalHomeLine(ONCE)).toEqual({
      eyebrow: 'Weight',
      headline: 'Weighed 8.9 lb on Sep 20, 2026, down from 9.9 lb on Aug 4, 2026',
      count: 'One reading so far, on a home scale. Weigh again this week to check',
      ask: null,
    });
  });
  it('a fall already under way, or a finding that does not say, is not called one reading so far', () => {
    for (const loneLow of [false, undefined, 'x' as never]) {
      expect(weightRecheckDetail({ ...ONCE, loneLow })).toBe('The latest was on a home scale. Weigh again this week to check');
    }
  });
  it('an earlier weight from the vet, or typed in late, says so', () => {
    expect(weightRecheckDetail({ ...ONCE, highBefore: { kg: 4.491, source: 'clinic', confirmed: true }, highBeforeEnteredDay: '2026-09-01' }))
      .toBe('One reading so far, on a home scale. The earlier one was at the vet, typed in on Sep 1, 2026. Weigh again this week to check');
  });
  it('with nothing but its type it still asks', () => {
    expect(signalHomeLine({ type: 'weight_recheck', priorityClass: 'insight' })).toEqual({
      eyebrow: 'Weight', headline: WEIGHT_DROP_UNREAD, count: 'Weigh again this week to check', ask: null,
    });
  });
});
