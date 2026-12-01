import { recheckBaseDay, recheckChipDate } from './recheckPlan';
import { localDateKey } from './vetVisits';

// CUL-2822, CV-06.1: the chips count from the later of the visit's day and today.

describe('recheckChipDate', () => {
  const NOW = new Date(2026, 10, 30, 23, 50);

  it('counts from the visit day when the visit is today', () => {
    expect(localDateKey(recheckChipDate(2, '2026-11-30', NOW))).toBe('2026-12-14');
    expect(localDateKey(recheckChipDate(6, '2026-11-30', NOW))).toBe('2027-01-11');
  });

  it('counts from today for an old visit, so no chip offers a date already past', () => {
    // Sep 16 + 2 weeks is Sep 30, two months gone by Nov 30.
    const two = recheckChipDate(2, '2026-09-16', NOW);
    expect(localDateKey(two)).toBe('2026-12-14');
    expect(two.getTime()).toBeGreaterThan(NOW.getTime());
  });

  it('counts from the visit day when the record dates the visit after today', () => {
    expect(localDateKey(recheckChipDate(2, '2026-12-05', NOW))).toBe('2026-12-19');
  });

  it('crosses a month and a year boundary without drifting a day', () => {
    const seeded = recheckChipDate(6, null, new Date(2026, 11, 20, 23, 45));
    expect([seeded.getFullYear(), seeded.getMonth(), seeded.getDate()]).toEqual([2027, 0, 31]);
  });

  it('is local noon, so a clock change cannot move the day', () => {
    expect(recheckChipDate(6, '2026-03-01', new Date(2026, 2, 1, 0, 5)).getHours()).toBe(12);
  });

  it('falls back to today on a day key it cannot read', () => {
    for (const bad of [null, undefined, '', 'soon', '2026-13-40', '2026-02-31']) {
      expect(localDateKey(recheckBaseDay(bad, NOW))).toBe('2026-11-30');
    }
  });

  it('hands back a fresh date each call', () => {
    const a = recheckBaseDay('2026-11-30', NOW);
    a.setDate(1);
    expect(localDateKey(recheckBaseDay('2026-11-30', NOW))).toBe('2026-11-30');
  });
});
