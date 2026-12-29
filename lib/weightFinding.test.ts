// CUL-1414: the weight warning's words, whole and with each field missing.
import type { WeightLossFinding } from './signal';
import { signalHomeLine } from './signalHomeLine';
import { WEIGHT_DROP_UNREAD, weightAsk, weightDetail, weightHeadline } from './weightFinding';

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
    headline: 'Weighed 8.1 lb on Nov 14, down from 9.7 lb on Jun 15',
    count: 'Both on a home scale. The earlier one was a single reading, typed in on Oct 9',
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
    expect(l?.count).toContain('One reading so far, so weigh again this week');
    expect(l?.ask).toMatch(/vet/);
  }
  expect(weightDetail(NYX)).not.toMatch(/weigh again/);
});

it('two places are each named with their day', () => {
  expect(weightDetail({ ...NYX, latest: { kg: 3.69, source: 'clinic', confirmed: true }, highBefore: { kg: 4.4, source: 'home_scale', confirmed: true }, highBeforeEnteredDay: undefined }))
    .toBe('The latest at the vet, the earlier one on a home scale');
});

it('days in two years carry their years', () => {
  expect(weightHeadline({ ...NYX, latestDay: '2027-01-04' })).toBe('Weighed 8.1 lb on Jan 4, 2027, down from 9.7 lb on Jun 15, 2026');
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
