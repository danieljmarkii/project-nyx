// The weight lane's predicate (EN-8, PR-19, CUL-1413). Every worked case in
// docs/nyx-weight-lane-requirements.md §5.3 and every counterexample on
// docs/clinical-ruling-sheet-2026-10.md §2.3, driven through the real function, plus the
// properties the spec names: the caveat and a raised row never together, an estimate never
// anchors, confirmation both ways, order invariance.
import {
  collapseWeighIns,
  compareWeighIns,
  weighInsRead,
  weightStory,
  noiseBandKg,
  isJuvenile,
  WEIGHT_RULES,
  type WeightReading,
  type WeightStoryInput,
} from './weightStory';

const NOW = Date.parse('2026-10-03T12:00:00Z');
const ADULT = '2020-01-01';
const home = (kg: number, at: string): WeightReading => ({ kg, occurredAt: `${at}T09:00:00Z`, source: 'home_scale' });
const clinic = (kg: number, at: string): WeightReading => ({ kg, occurredAt: `${at}T09:00:00Z`, source: 'clinic' });
const estimate = (kg: number, at: string): WeightReading => ({ kg, occurredAt: `${at}T09:00:00Z`, source: 'estimate' });
const story = (readings: WeightReading[], extra: Partial<WeightStoryInput> = {}) =>
  weightStory({ readings, nowMs: NOW, dateOfBirth: ADULT, ...extra });

function lcg(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

describe('the request for a second weigh-in (CUL-3463, W5)', () => {
  const near4 = [home(4.0, '2026-08-01'), home(3.98, '2026-08-20')];

  it('the issue\'s own case: 4.0, 3.98, then 3.75 once, says both ends and that it is one reading', () => {
    const s = story([...near4, home(3.75, '2026-09-20')]);
    expect(s).toMatchObject({ state: 'drop_unconfirmed', row: null });
    expect(s.unconfirmed).toMatchObject({
      says: { latest: { kg: 3.75, confirmed: false }, highBefore: { kg: 4.0, confirmed: true } },
      loneLow: true,
    });
  });

  it('it leaves when the next weigh-in decides the drop, either way', () => {
    for (const [kg, state] of [[3.75, 'drop_confirmed'], [3.72, 'drop_confirmed'], [3.97, 'within_noise']] as const) {
      const s = story([...near4, home(3.75, '2026-09-20'), home(kg, '2026-09-27')]);
      expect([kg, s.state, s.unconfirmed]).toEqual([kg, state, undefined]);
    }
  });

  it('a steady fall, or a return to a low already seen, is never called one reading so far', () => {
    for (const kgs of [[4.5, 4.23, 3.98], [4.0, 3.98, 3.81, 3.75], [4.0, 3.98, 3.75, 4.0, 3.75]]) {
      const s = story(kgs.map((kg, i) => home(kg, `2026-0${i + 4}-01`)));
      expect([kgs, s.state, s.unconfirmed?.loneLow]).toEqual([kgs, 'drop_unconfirmed', false]);
    }
    // Two low readings raised it, and one home reading back up does not answer it (CUL-3547).
    for (const kgs of [[4.0, 3.98, 3.75, 3.75, 4.01, 3.75], [4.4, 4.4, 4.1, 4.1, 4.42, 3.95], [4.0, 3.98, 3.75, 3.75, 4.01, 3.6]]) {
      const s = story(kgs.map((kg, i) => home(kg, `2026-0${i + 4}-01`)));
      expect([kgs, s.row !== null, s.unconfirmed]).toEqual([kgs, true, undefined]);
    }
  });

  it('one weigh-in saved twice inside a minute is still one: the request stays', () => {
    const at = (t: string): WeightReading => ({ kg: 3.75, occurredAt: `2026-09-20T09:00:${t}Z`, source: 'home_scale' });
    const s = story([...near4, at('00'), at('20')]);
    expect(s).toMatchObject({ state: 'drop_unconfirmed', latest: { confirmed: false } });
  });

  it('after a stand-down it names a weight from after it', () => {
    const s = story([home(5.0, '2026-06-01'), home(5.02, '2026-06-02'), home(4.4, '2026-07-01'), home(4.41, '2026-07-02'), home(4.42, '2026-08-01'), home(4.15, '2026-09-01')],
      { standDowns: ['2026-07-10T00:00:00Z'] });
    expect(s.unconfirmed?.says.highBefore.kg).toBe(4.42);
  });
});

describe('the states below a comparison', () => {
  it('none with no readings, one_reading with one', () => {
    expect(story([]).state).toBe('none');
    const one = story([clinic(3.73, '2026-09-16')]);
    expect(one.state).toBe('one_reading');
    expect(one.latest).toEqual({ kg: 3.73, occurredAt: '2026-09-16T09:00:00Z', source: 'clinic', confirmed: true });
    expect(story([home(3.73, '2026-09-16')]).latest?.confirmed).toBe(false);
  });

  it('a reading outside the 12-month window is not counted', () => {
    expect(story([home(4.4, '2025-09-01'), clinic(3.73, '2026-09-16')]).state).toBe('one_reading');
  });

  it('a future reading is not counted', () => {
    expect(story([clinic(3.73, '2026-09-16'), clinic(3.0, '2026-12-01')]).state).toBe('one_reading');
  });
});

describe('spec §5.3 worked cases', () => {
  const steady = [home(4.5, '2026-06-03'), home(4.23, '2026-07-03'), home(3.98, '2026-08-03'), home(3.74, '2026-09-03')];

  it('a steady 1.5%-a-week loss, monthly at home: a plain-row state at the 3rd reading, a row at the 4th', () => {
    const third = weightStory({ readings: steady.slice(0, 3), nowMs: Date.parse('2026-08-04T00:00:00Z'), dateOfBirth: ADULT });
    expect(third.row).toBeNull();
    // 4.23 is a confirmed level and 3.98 one reading below it past 5%: CUL-1390 W5's state.
    expect(third.state).toBe('drop_unconfirmed');
    const fourth = story(steady);
    expect(fourth.row).not.toBeNull();
    // W2 (adopted with W1): 4.50 → 3.74 is 0.76 kg, which confirms both ends; 16.9% is firm.
    // The sheet's "soft at the 4th reading" predates W2's adoption; this is the louder reading.
    expect(fourth.state).toBe('drop_firm');
    expect(fourth.row?.basis).toBe('noise_scaled');
    expect(fourth.row?.high.kg).toBe(4.5);
    expect(fourth.row?.low.kg).toBe(3.74);
  });

  it('a stable cat with one spike: no row, and the caveat (one end is a single reading)', () => {
    const s = story([home(4.0, '2026-06-04'), home(4.0, '2026-07-04'), home(4.2, '2026-08-04'), home(4.0, '2026-09-04')]);
    expect(s.row).toBeNull();
    expect(s.state).toBe('within_noise');
    expect(s.highBefore).toMatchObject({ kg: 4.2, confirmed: false });
  });

  it("GAP-20's counterexample 4.0, 4.5, 4.05: no row, no plain row, and the sentence names the peak as one reading", () => {
    const s = story([home(4.0, '2026-07-04'), home(4.5, '2026-08-04'), home(4.05, '2026-09-04')]);
    expect(s.row).toBeNull();
    expect(s.state).toBe('down_unsupported');
    expect(s.highBefore).toMatchObject({ kg: 4.5, confirmed: false });
    expect(s.latest).toMatchObject({ kg: 4.05, confirmed: false });
  });

  it('a kitten levelling off: nothing', () => {
    const s = weightStory({
      readings: [home(2.05, '2026-09-01'), home(2.02, '2026-09-08'), home(2.04, '2026-09-15')],
      nowMs: NOW,
      dateOfBirth: '2026-03-01',
    });
    expect(s.row).toBeNull();
  });

  it('clinic 4.50, then a home scale that reads 0.25 low twice: nothing (line plus band)', () => {
    const s = story([clinic(4.5, '2026-07-01'), home(4.25, '2026-08-01'), home(4.26, '2026-09-01')]);
    expect(s.row).toBeNull();
  });
});

describe('ruling sheet §2.3 counterexamples', () => {
  it('W1/W2 · the Nyx record (4.4 kg home in June, 3.73 kg at the clinic): the firm row, both ends named', () => {
    const s = story([home(4.4, '2026-06-15'), clinic(3.73, '2026-09-16')]);
    expect(s.state).toBe('drop_firm');
    expect(s.row).toMatchObject({
      tier: 'firm',
      basis: 'noise_scaled',
      mixedInstruments: true,
      high: { kg: 4.4, source: 'home_scale', confirmed: true },
      low: { kg: 3.73, source: 'clinic', confirmed: true },
    });
  });

  it('W1 · the Nyx record with Sep 16 left on a home scale: still the firm row (W2 confirms both ends)', () => {
    expect(story([home(4.4, '2026-06-15'), home(3.73, '2026-09-16')]).state).toBe('drop_firm');
  });

  it('W1 · today\'s Nyx record (one reading): silent', () => {
    expect(story([home(3.73, '2026-09-16')]).row).toBeNull();
  });

  it('W1 · a lone high reading, then lower readings that differ: the soft row, saying the high was one reading', () => {
    // 4.2 once, then three readings that are not exact copies (the sheet's 3.73 × 3, see below).
    const s = story([home(4.2, '2026-06-03'), home(3.74, '2026-07-03'), home(3.73, '2026-08-03'), home(3.72, '2026-09-03')]);
    expect(s.state).toBe('drop_confirmed');
    expect(s.row).toMatchObject({ tier: 'soft', basis: 'single_high', high: { kg: 4.2, confirmed: false } });
  });

  it('W1 · the sheet\'s literal 4.2 then 3.73 × 3: the soft row (Q3.1 A, CUL-1544: exact repeats confirm)', () => {
    const s = story([home(4.2, '2026-06-03'), home(3.73, '2026-07-03'), home(3.73, '2026-08-03'), home(3.73, '2026-09-03')]);
    expect(s.row).toMatchObject({ tier: 'soft', basis: 'single_high' });
  });

  it('Q3.1 · the ruling\'s own cases: a repeated lower plateau, and a re-weigh that matches exactly', () => {
    const lb = (n: number) => Math.round((n / 2.20462) * 1000) / 1000;
    const plateau = [9.9, 9.9, 9.9, 9.9, 8.8, 8.8, 8.8, 8.8].map((n, i) => home(lb(n), `2026-0${i + 1}-01`));
    expect(story(plateau).state).toBe('drop_firm');
    expect(story([home(4.49, '2026-04-01'), home(4.49, '2026-05-01'), home(3.99, '2026-08-01'), home(3.99, '2026-09-01')]).state).toBe('drop_firm');
    const once = [home(4.4, '2026-07-01'), home(4.38, '2026-07-20'), home(3.9, '2026-09-01')];
    expect(story(once).state).toBe('drop_unconfirmed');
    expect(story([...once, home(3.9, '2026-09-08')]).state).toBe('drop_firm');
  });

  it('W2 · a 3 kg cat, 3.0 once then 2.6 twice: the soft row through W1\'s fix', () => {
    const s = story([home(3.0, '2026-07-03'), home(2.6, '2026-08-03'), home(2.61, '2026-09-03')]);
    expect(s.row).toMatchObject({ tier: 'soft', basis: 'single_high' });
  });

  it('W2 · 0.6 kg confirms both ends but the 5% line still applies: a 30 kg dog down 0.6 kg raises nothing', () => {
    expect(story([home(30, '2026-08-03'), home(29.4, '2026-09-03')]).row).toBeNull();
  });

  it('W4 · a healthy cat at 4.12 kg in March, 3.90 kg in July on a kitchen scale: needs two agreeing readings', () => {
    const one = story([home(4.12, '2026-03-03'), home(3.9, '2026-07-03')]);
    expect(one.row).toBeNull();
    // Two agreeing readings at each end confirm both levels: 4.10 → 3.91 is 4.6%, under 5%.
    const pairs = story([home(4.12, '2026-03-03'), home(4.1, '2026-04-03'), home(3.9, '2026-07-03'), home(3.91, '2026-08-03')]);
    expect(pairs.row).toBeNull();
    // A real 6% between confirmed levels fires.
    const real = story([home(4.12, '2026-03-03'), home(4.1, '2026-04-03'), home(3.84, '2026-07-03'), home(3.85, '2026-08-03')]);
    expect(real.row).toMatchObject({ tier: 'soft', basis: 'confirmed_levels' });
  });

  it('W5 · a kitten weighed weekly that peaks then slides raises a row once a confirmed drop clears the band', () => {
    const kg = [1.0, 1.1, 1.2, 1.1, 1.05, 1.0, 0.95];
    const days = ['2026-08-01', '2026-08-08', '2026-08-15', '2026-08-22', '2026-08-29', '2026-09-05', '2026-09-12'];
    const kitten = (n: number) =>
      weightStory({ readings: kg.slice(0, n).map((k, i) => home(k, days[i])), nowMs: NOW, dateOfBirth: '2026-04-01' });
    const firstRow = [3, 4, 5, 6, 7].find((n) => kitten(n).row !== null);
    // The sheet measured the seventh reading on PMD-9 alone. W1's louder fix (adopted with it)
    // raises the soft row at the sixth: 1.05 confirmed is 12.5% below the single 1.2 peak.
    expect(firstRow).toBe(6);
    expect(kitten(6).row).toMatchObject({ tier: 'soft', basis: 'single_high', high: { kg: 1.2, confirmed: false } });
    // A 10% confirmed drop is firm for a juvenile too (W5's first fix), never capped at soft.
    const sharp = weightStory({
      readings: [home(1.2, '2026-08-01'), home(1.21, '2026-08-08'), home(1.05, '2026-08-15'), home(1.06, '2026-08-22')],
      nowMs: NOW,
      dateOfBirth: '2026-04-01',
    });
    expect(sharp.row?.tier).toBe('firm');
  });

  it('W5 · an unknown birthday reads young', () => {
    expect(isJuvenile(null, NOW)).toBe(true);
    expect(isJuvenile('not a date', NOW)).toBe(true);
    expect(isJuvenile('2026-03-01', NOW)).toBe(true);
    expect(isJuvenile('2025-10-02', NOW)).toBe(false);
    // A confirmed 4.5% drop (0.27 kg, past the 0.23 kg band): soft for a juvenile, nothing for an adult.
    const readings = [home(6.0, '2026-07-01'), home(6.01, '2026-07-08'), home(5.72, '2026-09-01'), home(5.73, '2026-09-08')];
    expect(weightStory({ readings, nowMs: NOW, dateOfBirth: null }).row?.tier).toBe('soft');
    expect(weightStory({ readings, nowMs: NOW, dateOfBirth: ADULT }).row).toBeNull();
  });

  it('W6 · a plan: the soft line is off, 2% a week is firm, and the cumulative line fires at 10%', () => {
    const plan = { startedAt: '2026-08-01T00:00:00Z', recheckAt: '2026-12-01T00:00:00Z' };
    // 6% confirmed over eight weeks: under 2% a week and under 10%: silent while planned.
    const slow = [home(5.0, '2026-08-02'), home(5.01, '2026-08-09'), home(4.7, '2026-09-20'), home(4.71, '2026-09-27')];
    expect(story(slow, { plans: [plan] }).row).toBeNull();
    expect(story(slow).row?.tier).toBe('soft');
    // 5.8% in eight days: faster than 2% a week.
    const fast = [home(5.0, '2026-09-12'), home(5.01, '2026-09-13'), home(4.7, '2026-09-19'), home(4.71, '2026-09-20')];
    expect(story(fast, { plans: [plan] }).row).toMatchObject({ tier: 'firm', basis: 'planned_rate', planned: true });
    // 1.5% a week for eight weeks, about 12%: under the rate, past the cumulative 10%.
    const long = [home(5.0, '2026-08-02'), home(5.01, '2026-08-03'), home(4.4, '2026-09-27'), home(4.41, '2026-09-28')];
    expect(story(long, { plans: [plan] }).row).toMatchObject({ tier: 'firm', planned: true });
  });

  it('W6 · a plan lapses at its recheck date, or 12 weeks after it was set; then the loss is measured from its END level', () => {
    const slow = [home(5.0, '2026-08-02'), home(5.01, '2026-08-09'), home(4.7, '2026-09-20'), home(4.71, '2026-09-27')];
    // Lapsed Sep 30: the 6% the plan asked for is never measured against the pre-plan weight.
    expect(story(slow, { plans: [{ startedAt: '2026-08-01T00:00:00Z', recheckAt: '2026-09-30T00:00:00Z' }] }).row).toBeNull();
    // A further loss after the lapse, from the end level (4.71), is an ordinary soft row.
    const after = [...slow, home(4.45, '2026-10-01'), home(4.46, '2026-10-02')];
    expect(story(after, { plans: [{ startedAt: '2026-08-01T00:00:00Z', recheckAt: '2026-09-30T00:00:00Z' }] }).row).toMatchObject({
      tier: 'soft',
      planned: false,
      high: { kg: 4.7 },
    });
    // No recheck date: lapses 12 weeks on (Jul 1 → Sep 23), and the same rule applies.
    expect(story(slow, { plans: [{ startedAt: '2026-07-01T00:00:00Z' }] }).row).toBeNull();
  });

  it('W6 · a target above 10% is honoured: losing what the plan asked is not a card (adversarial pass)', () => {
    const plan = { startedAt: '2026-07-01T00:00:00Z', recheckAt: '2026-12-01T00:00:00Z', targetLossFrac: 0.15 };
    // 4.2 → 3.75 kg (10.7%) over eleven weeks, about 1% a week.
    const onPlan = [home(4.2, '2026-07-02'), home(4.21, '2026-07-09'), home(3.75, '2026-09-17'), home(3.76, '2026-09-24')];
    expect(story(onPlan, { plans: [plan] }).row).toBeNull();
    // Past the plan's own 15%: firm.
    const past = [home(4.2, '2026-07-02'), home(4.21, '2026-07-09'), home(3.5, '2026-09-24'), home(3.51, '2026-10-01')];
    expect(story(past, { plans: [plan] }).row).toMatchObject({ tier: 'firm', planned: true });
  });

  it('W6 · a plan that ends right after a single reading never re-raises its own loss (adversarial pass 2)', () => {
    const plan = { startedAt: '2026-08-01T00:00:00Z', recheckAt: '2026-12-01T00:00:00Z', endedAt: '2026-09-10T12:00:00Z', targetLossFrac: 0.15 };
    const readings = [home(5.0, '2026-08-01'), home(5.02, '2026-08-08'), home(4.4, '2026-09-10'), home(4.38, '2026-09-30')];
    expect(story(readings, { plans: [plan] }).row).toBeNull();
  });

  it('W6 · the visit\'s weigh-in just before the plan was set is its start level', () => {
    const plan = { startedAt: '2026-07-01T10:00:00Z', recheckAt: '2026-12-01T00:00:00Z' };
    const before = { kg: 5.0, occurredAt: '2026-07-01T09:40:00Z', source: 'clinic' as const };
    expect(story([before, clinic(4.3, '2026-08-30')], { plans: [plan] }).row).toMatchObject({ tier: 'firm', high: { kg: 5.0 } });
    // A reading days before the plan is not its start level.
    expect(story([clinic(5.0, '2026-06-20'), clinic(4.3, '2026-08-30')], { plans: [plan] }).row).toBeNull();
  });

  it('W6 · a target is clamped, and a plan that ends before it starts is ignored', () => {
    const readings = [home(5.0, '2026-08-02'), home(5.1, '2026-08-09'), home(4.9, '2026-09-20'), home(4.94, '2026-09-27')];
    // 1% would fire inside the noise band; the 2% floor keeps it quiet.
    expect(story(readings, { plans: [{ startedAt: '2026-08-01T00:00:00Z', recheckAt: '2026-12-01T00:00:00Z', targetLossFrac: 0.01 }] }).row).toBeNull();
    // 100% (or a percent typed as 10) would switch the cumulative line off; capped at 30%.
    const big = [home(5.0, '2026-07-02'), home(5.01, '2026-07-03'), home(3.4, '2026-09-27'), home(3.41, '2026-09-28')];
    expect(story(big, { plans: [{ startedAt: '2026-07-01T00:00:00Z', recheckAt: '2026-12-01T00:00:00Z', targetLossFrac: 10 }] }).row?.tier).toBe('firm');
    const broken = { startedAt: '2026-08-01T00:00:00Z', endedAt: '2026-07-01T00:00:00Z' };
    const loss = [home(5.0, '2026-06-01'), home(5.02, '2026-06-08'), home(4.4, '2026-09-20'), home(4.42, '2026-09-27')];
    expect(story(loss, { plans: [broken] }).row?.tier).toBe('firm');
  });

  it('W6 · a recheck date before the start is read as none (adversarial pass 3)', () => {
    const readings = [home(6.0, '2026-01-01'), home(6.02, '2026-01-02'), home(5.4, '2026-09-25'), home(5.42, '2026-09-26')];
    const typo = { startedAt: '2026-09-20T12:00:00Z', recheckAt: '2026-02-01T00:00:00Z' };
    // Read as a running plan from Sep 20 (12 weeks): the earlier loss is pre-plan and does not
    // anchor, but no history is erased by a phantom end on Feb 1.
    expect(story(readings, { plans: [typo] }).row).toBeNull();
    expect(story(readings).row).not.toBeNull();
    // An older typo plan lapses 12 weeks after its start (Apr 4), not on its phantom recheck;
    // the readings before its start still never anchor again (attack 12).
    const old = { startedAt: '2026-01-10T12:00:00Z', recheckAt: '2025-12-01T00:00:00Z' };
    expect(story(readings, { plans: [old] }).row).toBeNull();
  });

  it('W6 · a recheck date more than a year out is capped at a year (final adversarial pass)', () => {
    const readings = [
      home(6.0, '2025-12-01'), home(6.02, '2025-12-08'), home(6.0, '2026-08-20'), home(6.01, '2026-08-27'),
      home(5.6, '2026-09-20'), home(5.62, '2026-09-27'),
    ];
    // Set Nov 2025 with a 2062 typo: capped at Nov 2026, still running, so the soft line is off.
    expect(story(readings, { plans: [{ startedAt: '2025-11-01T00:00:00Z', recheckAt: '2062-01-01T00:00:00Z' }] }).row).toBeNull();
    // Set Sep 2025 with the same typo: capped at Sep 1 2026, so it has ended and the loss after
    // it is an ordinary soft row from the end level, never silenced for decades.
    expect(story(readings, { plans: [{ startedAt: '2025-09-01T00:00:00Z', recheckAt: '2062-01-01T00:00:00Z' }] }).row).toMatchObject({
      tier: 'soft',
      planned: false,
    });
  });

  it('W6 · a plan that ended at its goal: the cat holding there raises nothing (counterexample 1)', () => {
    const readings = [home(7.0, '2026-03-02'), home(7.01, '2026-03-09'), home(6.3, '2026-06-20'), home(6.31, '2026-06-27'), home(6.3, '2026-09-01'), home(6.31, '2026-09-20')];
    expect(story(readings, { plans: [{ startedAt: '2026-03-01T00:00:00Z', recheckAt: '2026-07-15T00:00:00Z', endedAt: '2026-06-30T00:00:00Z' }] }).row).toBeNull();
  });

  it('W6 · pre-plan readings never anchor again, during the plan or after it ends (attack 12)', () => {
    const readings = [home(6.0, '2026-06-01'), home(6.01, '2026-06-08'), home(5.3, '2026-09-20'), home(5.31, '2026-09-27')];
    expect(story(readings).row?.tier).toBe('firm');
    const ended = { startedAt: '2026-07-01T00:00:00Z', endedAt: '2026-09-01T00:00:00Z' };
    expect(story(readings, { plans: [ended] }).row).toBeNull();
  });

  it('W8 · species is not an input: every species gets the rows', () => {
    // The predicate takes no species; detection passes every pet through.
    expect(story([home(4.4, '2026-06-15'), clinic(3.73, '2026-09-16')]).row).not.toBeNull();
  });
});

describe('estimates (WG-3, attack 6)', () => {
  it('an estimate never anchors, never counts, and is listed as not counted', () => {
    const s = story([estimate(4.4, '2026-06-15'), clinic(3.73, '2026-09-16')]);
    expect(s.state).toBe('one_reading');
    expect(s.row).toBeNull();
    expect(s.notCounted).toEqual([estimate(4.4, '2026-06-15')]);
  });

  it('relabelling a low reading as an estimate removes it from the decision and keeps it listed', () => {
    const s = story([clinic(4.4, '2026-06-15'), estimate(3.73, '2026-09-16')]);
    expect(s.row).toBeNull();
    expect(s.notCounted).toHaveLength(1);
  });
});

describe('stand-downs (spec §5.5, attack 11)', () => {
  it('the drop the owner stood down never re-raises itself; a further loss after it does', () => {
    const readings = [clinic(4.4, '2026-06-15'), clinic(3.73, '2026-09-16')];
    expect(story(readings).row).not.toBeNull();
    expect(story(readings, { standDowns: ['2026-09-20T00:00:00Z'] }).row).toBeNull();
    const after = [...readings, clinic(3.9, '2026-09-25'), clinic(3.5, '2026-10-01')];
    expect(story(after, { standDowns: ['2026-09-20T00:00:00Z'] }).row).toMatchObject({ tier: 'firm', high: { kg: 3.9 } });
  });

  it('a relapse after "she\'s gained it back" is measured from the weight she regained (adversarial pass)', () => {
    const readings = [
      home(4.5, '2026-03-01'), home(4.48, '2026-03-08'),
      home(4.0, '2026-05-01'), home(4.02, '2026-05-08'),
      home(4.5, '2026-07-01'), home(4.49, '2026-07-08'),
      home(4.2, '2026-08-01'), home(4.21, '2026-08-15'), home(4.21, '2026-09-01'), home(4.19, '2026-09-15'),
    ];
    const s = story(readings, { standDowns: ['2026-07-10T00:00:00Z'] });
    expect(s.row).toMatchObject({ tier: 'soft' });
    // The row names the level the stand-down kept (the lower of the regained pair), never the
    // March high before it.
    expect(s.row?.says.highBefore).toMatchObject({ kg: 4.49, confirmed: true });
  });

  // Adversarial pass 3.
  it('a vet-confirmed regain anchors the next finding: a relapse after it raises a row', () => {
    const readings = [
      home(5.0, '2026-06-01'), home(5.02, '2026-06-02'), home(4.4, '2026-07-01'), home(4.42, '2026-07-02'),
      clinic(5.1, '2026-08-01'), home(4.3, '2026-09-10'), home(4.32, '2026-09-11'),
    ];
    expect(story(readings, { standDowns: ['2026-08-02T00:00:00Z'] }).row).toMatchObject({ tier: 'firm', high: { kg: 5.1, source: 'clinic' } });
  });

  it('a weight read twice before a stand-down is the level there (Q3.1 A), so a fall from it raises a row', () => {
    const readings = [
      home(5.0, '2026-08-01'), home(5.02, '2026-08-02'), home(4.4, '2026-08-10'), home(4.42, '2026-08-11'),
      home(5.5, '2026-08-20'), home(5.5, '2026-08-21'), home(4.4, '2026-09-10'), home(4.42, '2026-09-11'),
    ];
    expect(story(readings, { standDowns: ['2026-08-22T00:00:00Z'] }).row).toMatchObject({ high: { kg: 5.5 } });
    const sameInstant = [home(6.32, '2026-08-01'), home(7.38, '2026-08-02'), home(7.38, '2026-08-02'), home(6.3, '2026-09-10'), home(6.31, '2026-09-11')];
    expect(story(sameInstant, { standDowns: ['2026-08-03T00:00:00Z'] }).row).toBeNull();
  });

  // Adversarial pass 2: a row raised on a single low reading, then stood down, came straight back.
  it('a stood-down drop on a single low reading stays down, home pair or clinic + home', () => {
    const homeDrop = [home(5.0, '2026-08-01'), home(5.02, '2026-08-08'), home(4.4, '2026-08-15')];
    expect(story(homeDrop).row?.tier).toBe('firm');
    expect(story(homeDrop, { standDowns: ['2026-08-15T12:00:00Z'] }).row).toBeNull();
    expect(story([...homeDrop, home(4.38, '2026-08-22')], { standDowns: ['2026-08-15T12:00:00Z'] }).row).toBeNull();
    expect(
      story([...homeDrop, home(4.38, '2026-08-22')], { standDowns: ['2026-08-15T12:00:00Z', '2026-08-20T00:00:00Z'] }).row,
    ).toBeNull();
    const mixed = [clinic(5.0, '2026-08-01'), home(4.4, '2026-08-08')];
    expect(story(mixed).row).not.toBeNull();
    expect(story(mixed, { standDowns: ['2026-08-08T12:00:00Z'] }).row).toBeNull();
    // …and a further real loss from the stood-down weight still raises a new row.
    const further = [...homeDrop, home(3.95, '2026-09-20'), home(3.96, '2026-09-27')];
    expect(story(further, { standDowns: ['2026-08-15T12:00:00Z'] }).row).toMatchObject({ high: { kg: 4.4 } });
  });
});

describe('the caveat and the sentence (adversarial pass)', () => {
  it('a slow, steady home-scale decline never carries the noise caveat (attack 5)', () => {
    const kg = [4.0, 3.98, 3.96, 3.94, 3.92, 3.9, 3.88, 3.86, 3.84, 3.82, 3.81];
    for (let n = 3; n <= kg.length; n++) {
      const readings = kg.slice(0, n).map((k, i) => home(k, `2026-07-${String(i + 1).padStart(2, '0')}`));
      expect(story(readings).state).not.toBe('within_noise');
    }
  });

  it('a single dip after two agreeing readings keeps its caveat (adversarial pass 2)', () => {
    expect(story([home(4.0, '2026-08-01'), home(3.99, '2026-08-08'), home(3.81, '2026-08-15')]).state).toBe('within_noise');
  });

  it('two readings ten months apart never support each other', () => {
    const s = story([home(4.0, '2025-11-10'), home(3.91, '2026-09-10')]);
    expect(s.highBefore?.confirmed).toBe(false);
    expect(s.latest?.confirmed).toBe(false);
  });

  it('a paired high is not "one reading"; a lone latest reading is', () => {
    const s = story([home(4.5, '2026-06-01'), home(4.48, '2026-06-08'), home(4.2, '2026-08-01'), home(4.22, '2026-08-08'), home(3.95, '2026-09-20')]);
    expect(s.highBefore).toMatchObject({ kg: 4.5, confirmed: true });
    expect(s.latest).toMatchObject({ kg: 3.95, confirmed: false });
  });

  it('a reading a few minutes ahead of the server clock still counts (the weigh-in\'s own regen)', () => {
    const soon = new Date(NOW + 5 * 60_000).toISOString();
    expect(story([clinic(4.4, '2026-06-15'), { kg: 3.73, occurredAt: soon, source: 'clinic' }]).row).not.toBeNull();
  });
});

describe('confirmation, both ways', () => {
  it('a clinic reading is confirmed alone; a home reading needs its neighbour', () => {
    expect(story([clinic(4.4, '2026-06-15'), clinic(3.95, '2026-09-16')]).row?.tier).toBe('firm');
    // 4.4 → 3.95 (10.2%) on single home readings: 0.45 kg is under W2's 0.6 kg, and no level is
    // confirmed, so no row; W1's fix needs a CONFIRMED low.
    expect(story([home(4.4, '2026-06-15'), home(3.95, '2026-09-16')]).row).toBeNull();
    expect(story([home(4.4, '2026-06-15'), home(3.95, '2026-09-16'), home(3.94, '2026-09-23')]).row).toMatchObject({
      basis: 'single_high',
    });
  });

  it('a low clinic reading never becomes its own comparison (attack 2)', () => {
    const s = story([clinic(4.0, '2026-06-15'), clinic(3.6, '2026-09-16')]);
    expect(s.row?.high.kg).toBe(4.0);
    expect(s.highBefore?.kg).toBe(4.0);
  });
});

describe('properties', () => {
  // A deterministic generator: no Math.random, so a failure reproduces.
  const SOURCES = ['clinic', 'home_scale', 'home_scale', 'estimate'] as const;
  function randomRecord(rand: () => number): WeightReading[] {
    const n = Math.floor(rand() * 8);
    const base = 2 + rand() * 30;
    const out: WeightReading[] = [];
    let t = NOW - 360 * 86_400_000;
    for (let i = 0; i < n; i++) {
      t += Math.floor(rand() * 50 + 1) * 86_400_000;
      if (t > NOW) break;
      const kg = Math.round(base * (0.8 + rand() * 0.3) * 100) / 100;
      out.push({ kg, occurredAt: new Date(t).toISOString(), source: SOURCES[Math.floor(rand() * SOURCES.length)] });
    }
    return out;
  }

  it('the caveat state and a raised row never come from one input; row is set exactly on the drop states', () => {
    const rand = lcg(1413);
    for (let k = 0; k < 4000; k++) {
      const s = story(randomRecord(rand), { dateOfBirth: rand() < 0.3 ? null : ADULT });
      const raised = s.state === 'drop_confirmed' || s.state === 'drop_firm';
      expect(raised).toBe(s.row !== null);
      if (s.state === 'within_noise') expect(s.row).toBeNull();
      if (s.row) {
        expect(s.row.low.confirmed).toBe(true);
        expect(s.row.high.kg).toBeGreaterThan(s.row.low.kg);
        expect(s.row.high.confirmed || s.row.basis === 'single_high').toBe(true);
        if (s.row.basis === 'single_high') expect(s.row.tier).toBe('soft');
      }
    }
  });

  it('an estimate never changes the decision, wherever it sits', () => {
    const rand = lcg(7);
    for (let k = 0; k < 2000; k++) {
      const rec = randomRecord(rand).filter((r) => r.source !== 'estimate');
      const withEstimates = [...rec, estimate(50, '2026-05-01'), estimate(1, '2026-09-30')];
      const a = story(rec);
      const b = story(withEstimates);
      expect(b.state).toBe(a.state);
      expect(b.row).toEqual(a.row);
    }
  });

  it('the answer does not depend on the order the read returned', () => {
    const rand = lcg(99);
    for (let k = 0; k < 2000; k++) {
      const rec = randomRecord(rand);
      const a = story(rec);
      const b = story([...rec].reverse());
      expect(b.state).toBe(a.state);
      expect(b.row).toEqual(a.row);
    }
  });

  // CUL-3378's own case: 9.7 lb and its correction, 8.2 lb, at one instant.
  it('at one instant the entry made last is the latest, whichever order the read chose', () => {
    const at = '2026-09-16T10:30:00+00:00';
    const pair = (wrongMade: string, rightMade: string): WeightReading[] => [
      home(4.45, '2026-07-01'), home(4.42, '2026-08-01'),
      { kg: 4.4, occurredAt: at, source: 'home_scale', createdAt: wrongMade },
      { kg: 3.72, occurredAt: '2026-09-16T10:30:00.000Z', source: 'home_scale', createdAt: rightMade },
    ];
    const corrected = pair('2026-09-16T10:31:00.000Z', '2026-09-16T10:32:00+00:00');
    for (const rows of [corrected, [...corrected].reverse()]) {
      const s = story(rows);
      expect(s.latest?.kg).toBe(3.72);
      expect(s.state).toBe('drop_firm');
    }
    // The other way round, the heavier one is the correction.
    expect(story(pair('2026-09-16T10:32:00Z', '2026-09-16T10:31:00Z')).latest?.kg).toBe(4.4);
  });

  // CUL-3380: 4.40 logged "now" at 10:30:42, then the 3.72 correction set to 10:30 by the picker.
  it('under a minute apart the entry made last is the latest, and one weigh-in', () => {
    const pair = (wrongMade: string, rightMade: string): WeightReading[] => [
      home(4.45, '2026-07-01'), home(4.42, '2026-08-01'),
      { kg: 4.4, occurredAt: '2026-09-16T10:30:42+00:00', source: 'home_scale', createdAt: wrongMade },
      { kg: 3.72, occurredAt: '2026-09-16T10:30:00.000Z', source: 'home_scale', createdAt: rightMade },
    ];
    const corrected = pair('2026-09-16T10:31:00.000Z', '2026-09-16T10:32:00+00:00');
    for (const rows of [corrected, [...corrected].reverse()]) {
      const s = story(rows);
      expect(s.latest?.kg).toBe(3.72);
      expect(s.state).toBe('drop_firm');
      expect(weighInsRead({ readings: rows, nowMs: NOW, dateOfBirth: ADULT })).toEqual({ count: 3, windowDays: 365 });
    }
    expect(story(pair('2026-09-16T10:32:00Z', '2026-09-16T10:31:00Z')).latest?.kg).toBe(4.4);
  });

  it('two scale readings inside a minute still confirm a drop between them', () => {
    const twice = [home(4.4, '2026-07-01'), home(4.41, '2026-08-01'),
      { kg: 4.12, occurredAt: '2026-09-16T10:30:00Z', source: 'home_scale' as const, createdAt: '2026-09-16T10:30:05Z' },
      { kg: 4.1, occurredAt: '2026-09-16T10:30:30Z', source: 'home_scale' as const, createdAt: '2026-09-16T10:30:35Z' }];
    expect(story(twice).row).not.toBeNull();
    expect(story(twice.slice(0, 3)).row).toBeNull(); // one of them alone does not
  });

  // [seconds into 10:30, kg, entered] on Sep 16.
  const minute = (...rows: [number, number, number][]): WeightReading[] => rows.map(([s, kg, made]) => ({
    kg, source: 'home_scale', occurredAt: new Date(Date.parse('2026-09-16T10:30:00Z') + s * 1000).toISOString(),
    createdAt: new Date(Date.parse('2026-09-16T11:00:00Z') + made * 1000).toISOString(),
  }));

  it('a corrected typo is never the high a loss is measured from, whichever clock time it carries', () => {
    const level = [home(3.72, '2026-05-01'), home(3.73, '2026-08-01')];
    for (const wrongAt of [-20, 42]) {
      const s = story([...level, ...minute([wrongAt, 4.5, 1], [0, 3.72, 2])]);
      expect([s.state, s.highBefore?.kg]).toEqual(['level_or_up', 3.73]);
      // Nor once a later weigh-in follows it.
      expect(story([...level, ...minute([wrongAt, 4.5, 1], [0, 3.72, 2]), home(3.71, '2026-09-20')]).row).toBeNull();
    }
  });

  it('a corrected typo never takes away a loss the readings around it confirm', () => {
    const lost = [home(4.45, '2026-05-01'), home(4.42, '2026-06-01'), home(3.96, '2026-08-01'), home(3.94, '2026-08-20')];
    const alone = story([...lost, ...minute([0, 3.93, 2])]).row;
    expect(alone).not.toBeNull();
    for (const typo of [4.4, 9, 0.4]) {
      const s = story([...lost, ...minute([42, typo, 1], [0, 3.93, 2])]).row;
      expect([s?.tier, s?.high.kg]).toEqual([alone?.tier, alone?.high.kg]);
      expect(s!.low.kg).toBeLessThanOrEqual(alone!.low.kg);
    }
  });

  it('a replaced typo never comes between two readings that confirm each other', () => {
    // Three entries in a minute: 3.96, a slip of 4.40, then 3.95.
    expect(story([home(4.42, '2026-07-10'), home(4.41, '2026-07-17'), home(3.97, '2026-07-24'),
      ...minute([20, 3.96, 1], [0, 4.4, 2], [55, 3.95, 3])]).state).toBe('drop_firm');
    // A slip of 3.70, then 4.41, then a real fall: the high stands on the readings that count.
    for (const wrongAt of [-20, 42]) {
      expect(story([home(4.2, '2026-08-01'), ...minute([wrongAt, 3.7, 1], [0, 4.41, 2]),
        home(3.97, '2026-09-20'), home(3.96, '2026-09-25')]).row).not.toBeNull();
    }
  });

  it('a typo corrected to the number of the weigh-in before never takes the row away', () => {
    const lost = [home(4.42, '2026-07-01'), home(4.41, '2026-07-10'), home(3.96, '2026-08-01'), home(3.95, '2026-08-20')];
    expect(story(lost).state).toBe('drop_firm');
    for (const typo of [4.4, 39.5, 9]) {
      for (const wrongAt of [-30, 30]) {
        expect(story([...lost, ...minute([wrongAt, typo, 1], [0, 3.95, 2])]).state).toBe('drop_firm');
      }
    }
  });

  it('support follows a run of replacements to the reading that counts', () => {
    expect(story([home(4.42, '2026-07-10'), home(4.41, '2026-07-17'),
      ...minute([0, 3.96, 1], [50, 3.95, 2], [100, 3.95, 3])]).state).toBe('drop_firm');
  });

  it('weighed twice at a stand-down, the level there is the weight it was', () => {
    const rec = [home(4.42, '2026-06-01'), home(4.41, '2026-06-10'), home(3.96, '2026-07-01'), home(3.95, '2026-07-10'),
      ...minute([0, 4.4, 1], [30, 4.42, 2]), home(4.1, '2026-09-20'), home(4.09, '2026-09-25')];
    expect(story(rec, { standDowns: ['2026-09-17T00:00:00Z'] }).row).not.toBeNull();
  });

  it('at a stand-down, a replaced reading from another scale never softens the loss after it', () => {
    const rec = (replaced: WeightReading[]) => [clinic(4.1, '2026-07-01'), ...replaced,
      { ...minute([0, 4.23, 2])[0], source: 'home_scale' as const }, clinic(3.6, '2026-09-25')];
    const at = { standDowns: ['2026-09-17T00:00:00Z'] };
    const other: WeightReading[] = [{ ...minute([30, 4.2, 1])[0], source: 'clinic' }, minute([30, 4.4, 1])[0]];
    for (const y of other) expect(story(rec([y]), at).row?.tier).toBe(story(rec([]), at).row?.tier);
    expect(story(rec([]), at).row?.tier).toBe('firm');
  });

  it('weighed twice in a minute is still the level a later loss is measured from', () => {
    const later = [home(4.12, '2026-09-20'), home(4.11, '2026-09-25')];
    expect(story([...minute([0, 4.42, 1], [30, 4.4, 2]), ...later]).row?.high.kg).toBe(4.4);
    expect(story([...minute([30, 4.4, 2]), ...later]).row).toBeNull();
  });

  // Whatever was typed and replaced, the readings that count never raise less than on their own.
  it('a replaced weight only ever adds support', () => {
    const rand = lcg(3380);
    const rank = { soft: 1, firm: 2 };
    const tier = (s: ReturnType<typeof story>) => (s.row ? rank[s.row.tier] : 0);
    let raised = 0;
    for (let k = 0; k < 3000; k++) {
      // Every other record on a coarse grid, as pounds to 0.1 are: repeats are where pairing stops.
      const base = randomRecord(rand).map((r) => ({
        // Each typed when it was taken: the replay hears them in that order.
        ...r, kg: k % 2 ? r.kg : Math.round(r.kg * 10) / 10, createdAt: new Date(Date.parse(r.occurredAt) + 120_000).toISOString(),
      }));
      const withTypos = base.flatMap((r) => (rand() < 0.4
        ? [r, { ...r, kg: r.kg * (0.6 + rand() * 0.8), occurredAt: new Date(Date.parse(r.occurredAt) + 1000 * (Math.floor(rand() * 80) - 40)).toISOString(), createdAt: new Date(Date.parse(r.occurredAt) + 60_000).toISOString() }]
        : [r]));
      const a = story(base);
      const b = story(withTypos);
      raised += tier(a) ? 1 : 0;
      expect(tier(b)).toBeGreaterThanOrEqual(tier(a));
      expect(b.latest?.kg).toBe(a.latest?.kg);
      expect(b.highBefore?.kg).toBe(a.highBefore?.kg);
    }
    expect(raised).toBeGreaterThan(100);
  });

  it('an estimate between two weigh-ins never reorders them', () => {
    const at = (kg: number, s: number, made: number, source: WeightReading['source']): WeightReading => (
      { kg, source, occurredAt: new Date(Date.parse('2026-09-16T10:30:00Z') + s * 1000).toISOString(), createdAt: new Date(Date.parse('2026-09-16T11:00:00Z') + made * 1000).toISOString() });
    expect(story([at(4.4, 0, 2, 'home_scale'), at(9, 50, 3, 'estimate'), at(3.7, 100, 1, 'home_scale')]).latest?.kg).toBe(3.7);
  });

  // [seconds, entered] in; the seconds that count out.
  it.each([
    ['in order, a minute between the first and the last', [[0, 1], [45, 2], [90, 3]], [90]],
    ['the middle one entered last takes both', [[0, 1], [45, 3], [90, 2]], [45]],
    ['the middle one entered first: the outer two are 90 seconds apart', [[0, 3], [45, 1], [90, 2]], [0, 90]],
    ['the same, the outer two swapped', [[0, 2], [45, 1], [90, 3]], [0, 90]],
    ['entered backwards', [[0, 3], [45, 2], [90, 1]], [0]],
    ['a pair, then a real one 70 seconds after the kept row and 28 after the other', [[0, 2], [42, 1], [70, 3]], [0, 70]],
    ['70 seconds apart', [[0, 2], [70, 1]], [0, 70]],
    ['a minute exactly', [[0, 2], [60, 1]], [0, 60]],
    ['a hair under a minute', [[0, 2], [59.999, 1]], [0]],
    ['entered at one moment: the later taken', [[0, 1], [30, 1]], [30]],
  ] as [string, [number, number][], number[]][])('collapse: %s', (_name, rows, kept) => {
    const t0 = Date.parse('2026-09-16T10:30:00Z');
    const iso = (s: number) => new Date(t0 + s * 1000).toISOString();
    const recs = rows.map(([s, made]) => ({ s, occurredAt: iso(s), createdAt: iso(3600 + made) }));
    for (const order of [recs, [...recs].reverse()]) {
      expect(collapseWeighIns(order).map((r) => r.s)).toEqual(kept);
      expect(collapseWeighIns(collapseWeighIns(order))).toEqual(collapseWeighIns(order));
    }
  });

  it('collapse: a time it cannot read replaces nothing and is not replaced', () => {
    const rows = [{ occurredAt: 'nope', createdAt: '2026-09-16T10:32:00Z' }, { occurredAt: 'nah' }, { occurredAt: '2026-09-16T10:30:00Z' }];
    expect(collapseWeighIns(rows)).toHaveLength(3);
  });

  it('compareWeighIns parses: a later millisecond is later, however the two are spelled', () => {
    const second = { occurredAt: '2026-09-16T10:30:00+00:00', createdAt: '2026-09-16T10:32:00Z' };
    const milli = { occurredAt: '2026-09-16T10:30:00.001+00:00', createdAt: '2026-09-16T10:31:00Z' };
    expect(milli.occurredAt.localeCompare(second.occurredAt)).toBeLessThan(0); // as text it is not
    expect(compareWeighIns(second, milli)).toBeLessThan(0);
    expect(compareWeighIns(milli, second)).toBeGreaterThan(0);
  });

  it('the band is the smaller of 5% and 0.5 lb', () => {
    expect(noiseBandKg(2)).toBeCloseTo(0.1);
    expect(noiseBandKg(30)).toBeCloseTo(WEIGHT_RULES.noiseKg);
  });
});

describe('a loss the app raised outlives the window (CUL-3478, ruled A 2026-12-29)', () => {
  const D0 = Date.parse('2025-01-01T09:00:00Z');
  const at = (day: number) => new Date(D0 + day * 86_400_000).toISOString();
  const on = (day: number, kg: number, more: Partial<WeightReading> = {}): WeightReading => ({ kg, occurredAt: at(day), source: 'home_scale', ...more });
  const asOf = (day: number, readings: WeightReading[], extra: Partial<WeightStoryInput> = {}) =>
    weightStory({ readings, nowMs: D0 + day * 86_400_000 + 3_600_000, dateOfBirth: ADULT, ...extra });
  const raised = [on(0, 4.4), on(14, 4.4), on(120, 4.1), on(134, 4.1)];
  const issue = [...raised, on(390, 3.85)];

  it("the issue's own pet: the later drop is measured from 4.4, by its date, and is never one reading so far", () => {
    const s = asOf(391, issue);
    expect(s.row?.says).toMatchObject({ latest: { kg: 3.85 }, highBefore: { kg: 4.4, occurredAt: at(0) } });
    expect(s.unconfirmed).toBeUndefined();
    expect(asOf(405, [...issue, on(404, 3.85)]).row).toMatchObject({ tier: 'firm', high: { kg: 4.4 }, low: { kg: 3.85 } });
    // The days it says it read reach the high it names.
    expect(s.windowDays).toBeGreaterThanOrEqual(391);
  });

  it('the row says the same thing the day before its weights turn a year old and long after', () => {
    for (const day of [364, 366, 480, 700, 1500]) {
      expect([day, asOf(day, raised).row]).toEqual([day, asOf(200, raised).row]);
    }
  });

  it('a loss the rule never raised keeps the window', () => {
    // 4.4 to 4.25 is under the line, so nothing was raised, and 3.95 is measured from 4.25 alone.
    const never = [on(0, 4.4), on(14, 4.4), on(120, 4.25), on(134, 4.25), on(400, 3.95), on(410, 3.95)];
    const s = asOf(411, never);
    expect(s.row).toMatchObject({ high: { kg: 4.25 } });
    expect(asOf(390, never.slice(0, 4))).toMatchObject({ row: null, highBefore: { kg: 4.25 }, windowDays: 365 });
  });

  it('regained, then lost again: measured from the weight regained, not the first high', () => {
    const regained = [...raised, on(200, 4.45), on(210, 4.45)];
    expect(asOf(580, regained)).toMatchObject({ state: 'none', windowDays: 365 });
    const again = [...regained, on(500, 4.2), on(510, 4.2)];
    expect(asOf(511, again).row).toMatchObject({ high: { kg: 4.45, occurredAt: at(200) } });
    // The second loss was raised too, so it outlives the window from its own high.
    expect(asOf(900, again).row).toMatchObject({ high: { kg: 4.45, occurredAt: at(200) } });
  });

  it('a regain and a second fall typed in on one late day is still a loss', () => {
    const late = { createdAt: at(800) };
    const s = asOf(801, [...raised, on(300, 4.4, late), on(314, 4.4, late), on(500, 4.1, late), on(514, 4.1, late)]);
    expect(s.row).toMatchObject({ high: { kg: 4.4, occurredAt: at(300) }, low: { kg: 4.1 } });
  });

  it('one home reading back at the high, or a weight just short of it, does not end it; a vet reading does', () => {
    const then = [on(500, 4.1), on(510, 4.1)];
    expect(asOf(511, [...raised, on(140, 4.45), ...then]).row).toMatchObject({ high: { kg: 4.4 } });
    expect(asOf(511, [...raised, on(140, 4.39), on(145, 4.39), ...then]).row).toMatchObject({ high: { kg: 4.4 } });
    const vet = [...raised, on(140, 4.4, { source: 'clinic' })];
    expect(asOf(510, vet)).toMatchObject({ row: null, windowDays: 365 });
  });

  it('stood down: gone, and a later weigh-in is not measured from the old high', () => {
    const standDowns = [at(150)];
    expect(asOf(400, raised, { standDowns })).toMatchObject({ row: null, windowDays: 365 });
    expect(asOf(405, [...issue, on(404, 3.85)], { standDowns }).row?.high.kg).not.toBe(4.4);
    // A stand-down from before it was raised was for something else.
    for (const day of [-10, 5]) expect(asOf(400, raised, { standDowns: [at(day)] }).row).toMatchObject({ high: { kg: 4.4 } });
  });

  it('a planned loss: a weight plan set after it ends it, and a loss inside the plan is never held', () => {
    expect(asOf(400, raised, { plans: [{ startedAt: at(150), recheckAt: at(200) }] })).toMatchObject({ row: null, windowDays: 365 });
    const slow = [on(0, 10, { source: 'clinic' }), on(60, 9.4, { source: 'clinic' }), on(120, 9.1, { source: 'clinic' })];
    const plans = [{ startedAt: at(0), endedAt: at(121) }];
    expect(asOf(125, slow, { plans }).row).toBeNull();
    expect(asOf(500, slow, { plans })).toMatchObject({ row: null, windowDays: 365 });
  });

  it('a kitten: the drop is raised by the young lines of its day, and growing past the high ends it', () => {
    const born = { dateOfBirth: '2024-10-01' };
    const drop = [on(0, 2.0), on(7, 2.0), on(20, 1.85), on(27, 1.85)];
    expect(asOf(600, drop, born).row).toMatchObject({ high: { kg: 2.0 } });
    expect(asOf(600, [...drop, on(60, 2.6), on(90, 3.1), on(200, 4.0)], born)).toMatchObject({ windowDays: 365 });
  });

  it('a wrong year: a weight typed today and dated outside the window was never warned about', () => {
    const now = [on(700, 4.0), on(710, 4.0)];
    const wrong = [on(330, 4.6, { createdAt: at(705) }), on(331, 4.6, { createdAt: at(705) }), ...now];
    expect(asOf(711, wrong)).toMatchObject({ row: null, windowDays: 365 });
    const history = [...raised.map((r) => ({ ...r, createdAt: at(600) })), ...now];
    expect(asOf(711, history)).toMatchObject({ row: null, windowDays: 365 });
    // A year in the future counts for nothing until it comes.
    expect(asOf(400, [...raised, on(900, 4.6)]).row).toEqual(asOf(200, raised).row);
  });

  it('a correction typed long after its weigh-in does not lose the warning', () => {
    const fixed = [...raised, { kg: 4.41, occurredAt: new Date(D0 + 20_000).toISOString(), createdAt: at(500), source: 'home_scale' as const }];
    expect(asOf(501, fixed).row).not.toBeNull();
  });

  it('an entry clock ahead of now still counts, and one with no entry time counts from its day', () => {
    expect(asOf(400, raised.map((r) => ({ ...r, createdAt: at(120 + 1) }))).row).not.toBeNull();
    expect(asOf(135, raised.map((r) => ({ ...r, createdAt: at(9000) }))).row).not.toBeNull();
    expect(asOf(400, raised.map((r) => ({ ...r, createdAt: 'not a date' }))).row).not.toBeNull();
  });

  it('with the lane off for the account nothing was raised, so the window stands', () => {
    expect(asOf(391, issue, { keepRaised: false })).toMatchObject({ windowDays: 365, highBefore: { kg: 4.1 } });
  });

  it('weighInsRead counts and dates what the story read', () => {
    const input = { readings: issue, nowMs: D0 + 391 * 86_400_000, dateOfBirth: ADULT };
    expect(weighInsRead(input)).toEqual({ count: 5, windowDays: 392 });
    expect(weighInsRead({ ...input, keepRaised: false })).toEqual({ count: 3, windowDays: 365 });
  });

  // Adversarial pass 1's records, each with the day and the answer it lost.
  const vet = { source: 'clinic' as const };
  it('a held vet weight never hides a home loss the window alone would raise, then or a year on', () => {
    const b1 = [on(0, 10.05, vet), on(100, 9.3, vet), on(380, 10.0), on(392, 9.38)];
    // The vet's own loss is told while both stand (the larger drop), and names the newest low.
    for (const day of [393, 700, 900]) expect([day, asOf(day, b1).row?.high.kg]).toEqual([day, 10.05]);
    expect(asOf(393, b1.slice(2)).row?.high.kg).toBe(10.0);
    const firm = [on(0, 20.1, vet), on(200, 18, vet), on(380, 20), on(392, 18.9)];
    expect(asOf(393, firm).row).not.toBeNull();
    expect(asOf(366, [on(0, 5.05, vet), on(200, 5), on(210, 5), on(300, 4.4)]).row?.tier).toBe('firm');
    const standDowns = [at(408)];
    expect(asOf(533, [on(167, 5), on(404, 5.5), on(488, 4.6), on(496, 4.72)], { standDowns }).row?.tier).toBe('firm');
  });

  it('a higher weight typed in after the loss was raised is held too', () => {
    const late = { createdAt: at(335) };
    const b2 = [on(0, 5.2, late), on(5, 5.2, late), on(300, 4.4), on(310, 4.4), on(330, 4.1), on(332, 4.1)];
    for (const day of [336, 371, 900]) expect([day, asOf(day, b2).row]).toEqual([day, expect.objectContaining({ tier: 'firm', high: expect.objectContaining({ kg: 5.2 }) })]);
  });

  it('a high that rests on the entry it replaced keeps it past a year', () => {
    const minute: WeightReading[] = [on(0, 5.1), { ...on(0, 5.0), occurredAt: new Date(D0 + 36_000).toISOString() }];
    for (const [kg, tier] of [[4.7, 'soft'], [4.45, 'firm']] as const) {
      const b3 = [...minute, on(100, kg), on(107, kg)];
      for (const day of [364, 366, 900]) expect([day, asOf(day, b3).row?.tier]).toEqual([day, tier]);
    }
  });

  it('an old vet weight never hides a home loss, so it is raised at once and held (Q4 W7)', () => {
    const b4 = [on(0, 20.1, vet), on(200, 20), on(300, 18.95)];
    for (const day of [301, 364, 366, 566, 1500]) expect([day, asOf(day, b4).row?.high.kg]).toEqual([day, 20]);
  });

  // Adversarial pass 2's records.
  it('an older, higher weight typed in late never ends a loss that is still going', () => {
    const b1 = [on(0, 10, vet), on(30, 9.4, vet), on(200, 8.6, vet), on(250, 9.6, vet), on(450, 9.3, vet), on(60, 10.1, { ...vet, createdAt: at(400) })];
    // It was firm at 8.6, and part of the way back does not lower it.
    for (const day of [451, 900]) expect([day, asOf(day, b1).row?.tier]).toEqual([day, 'firm']);
    const live = [on(0, 4.4), on(7, 4.4), on(30, 4.15), on(37, 4.15), on(200, 4.1), on(210, 4.1), on(100, 4.4, { ...vet, createdAt: at(400) })];
    for (const day of [399, 401, 600]) expect([day, asOf(day, day < 400 ? live.slice(0, 6) : live).row?.high.kg]).toEqual([day, 4.4]);
  });

  it('nor when the last two weights fall or rise a little instead of matching', () => {
    for (const [a, b] of [[4.11, 4.1], [4.1, 4.11], [4.1, 4.1]]) {
      const pair = [on(0, 4.4), on(7, 4.4), on(30, 4.15), on(37, 4.15), on(200, a), on(390, b), on(300, 4.4, { ...vet, createdAt: at(400) }), on(420, 4.1)];
      for (const day of [421, 900]) expect([a, b, day, asOf(day, pair).row?.high.kg]).toEqual([a, b, day, 4.4]);
    }
  });

  it('a fall of exactly 5% that the birthday raises is held', () => {
    const born = { dateOfBirth: '2024-04-05' };
    const b2 = [on(0, 4.4, vet), on(20, 4.18, vet)];
    expect(asOf(30, b2, born).row).toBeNull();
    for (const day of [120, 364, 366, 900]) expect([day, asOf(day, b2, born).row?.high.kg]).toEqual([day, 4.4]);
  });

  it('two losses at once: the one said more quietly is kept as well', () => {
    const b3 = [on(0, 10.05, vet), on(50, 9.2, vet), on(360, 10), on(364.5, 9.2)];
    for (const day of [720, 800]) expect([day, asOf(day + 1, [...b3, on(day, 9.38)]).row?.high.kg]).toEqual([day, 10.05]);
    // The vet's loss regained at the vet, the home one still stands.
    for (const day of [720, 800]) expect([day, asOf(day + 1, [...b3.slice(0, 2), on(200, 10.05, vet), ...b3.slice(2), on(day, 9.38)]).row?.high.kg]).toEqual([day, 10]);
  });

  it('beside a loss still open, one low reading is never called the only one so far', () => {
    const s = asOf(520, [...raised, on(200, 4.39), on(210, 4.39), on(515, 4.12)]);
    expect(s.unconfirmed?.loneLow ?? false).toBe(false);
  });

  it('property: never quieter than the window alone, nor than it was, until a new weigh-in', () => {
    let x = 7;
    const rand = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const loud = (s: ReturnType<typeof asOf>) => (s.row === null ? 0 : s.row.tier === 'firm' ? 2 : 1);
    let held = 0;
    for (let n = 0; n < 1500; n++) {
      let day = 0;
      const record = Array.from({ length: 2 + Math.floor(rand() * 8) }, () => {
        day += rand() < 0.1 ? 0 : 1 + Math.floor(rand() * 180);
        const r = on(day, Math.round((4.2 + rand() * 0.9) * 100) / 100, { source: rand() < 0.35 ? 'clinic' : 'home_scale' });
        const second = Math.floor(rand() * 50);
        return { ...r, occurredAt: new Date(Date.parse(r.occurredAt) + second * 1000).toISOString(),
          createdAt: rand() < 0.15 ? at(day + Math.floor(rand() * 400)) : new Date(Date.parse(r.occurredAt) + 60_000 + n).toISOString() };
      });
      const typedBy = Math.max(...record.map((r) => Math.ceil((Date.parse(r.createdAt) - D0) / 86_400_000)));
      const standDowns = rand() < 0.2 ? [at(Math.floor(rand() * day))] : [];
      let was = 0;
      for (const d of [typedBy + 1, typedBy + 90, typedBy + 200, typedBy + 300, typedBy + 366, typedBy + 1200]) {
        const now = loud(asOf(d, record, { standDowns }));
        const alone = loud(asOf(d, record, { standDowns, keepRaised: false }));
        expect([n, d, now >= alone, now >= was]).toEqual([n, d, true, true]);
        if (now > alone) held++;
        was = now;
      }
      expect(asOf(typedBy + 400, [...record].reverse(), { standDowns }).row).toEqual(asOf(typedBy + 400, record, { standDowns }).row);
    }
    expect(held).toBeGreaterThan(500);
  });

  it('a long record costs its square at worst, counted in weights read, never in seconds', () => {
    // Seconds depend on the machine (a 2.5 s limit failed on a busy one); how often it looks at a
    // weight does not. A loss past 10%, where the single-high rule has the most to compare.
    const looks = (n: number) => {
      let count = 0;
      const daily = Array.from({ length: n }, (_, i) => {
        const kg = Math.round((5 - (i * 1.2) / n + (i % 7) * 0.02) * 100) / 100;
        return Object.defineProperty(on(i, kg), 'kg', { enumerable: true, get: () => (count++, kg) });
      });
      expect(asOf(n, daily).row).not.toBeNull();
      return count;
    };
    const [short, long] = [looks(600), looks(1200)];
    expect(short).toBeGreaterThan(0);
    // Twice the record: 4 times the work is the square, 8 would be the cube.
    expect(long / short).toBeLessThan(5.5);
  });
});

describe('only an answer ends what the app said about a loss (CUL-3547 and CUL-3542, ruled A 2026-12-30)', () => {
  const D0 = Date.parse('2025-01-01T09:00:00Z');
  const at = (day: number) => new Date(D0 + day * 86_400_000).toISOString();
  const h = (day: number, kg: number, more: Partial<WeightReading> = {}): WeightReading => ({ kg, occurredAt: at(day), source: 'home_scale', ...more });
  const v = (day: number, kg: number, more: Partial<WeightReading> = {}): WeightReading => h(day, kg, { source: 'clinic', ...more });
  const asOf = (day: number, readings: WeightReading[], extra: Partial<WeightStoryInput> = {}) =>
    weightStory({ readings, nowMs: D0 + day * 86_400_000 + 3_600_000, dateOfBirth: ADULT, ...extra });
  const tier = (s: ReturnType<typeof asOf>) => s.row?.tier ?? (s.unconfirmed ? 'asked' : null);

  it('instance 1: a home weigh-in that matches the vet\'s low keeps the warning, and is the one said', () => {
    const vets = [v(0, 4.2), v(20, 3.93)];
    expect(tier(asOf(21, vets))).toBe('soft');
    for (const day of [31, 370, 900]) {
      const s = asOf(day, [...vets, h(30, 3.93)]);
      expect([day, tier(s), s.row?.high.kg, s.row?.says.latest.occurredAt]).toEqual([day, 'soft', 4.2, at(30)]);
    }
  });

  it('instance 2: two home weigh-ins under the vet\'s low keep it', () => {
    const r = [v(0, 4.33), v(30, 4.05), h(40, 3.99), h(50, 4.04)];
    for (const day of [31, 41, 51, 400, 900]) expect([day, asOf(day, r.filter((x) => x.occurredAt <= at(day))).row?.high.kg]).toEqual([day, 4.33]);
  });

  it('instance 3: a home weight in the same minute as the vet\'s is a second scale, not a correction', () => {
    const beside = h(0, 4.42, { occurredAt: new Date(D0 + 30_000).toISOString(), createdAt: at(100) });
    const vets = [v(0, 4.42), v(72, 4.19)];
    for (const day of [101, 400]) expect([day, tier(asOf(day, [...vets, beside]))]).toEqual([day, 'soft']);
    // Typed first, or typed before the loss, it is the same answer.
    expect(tier(asOf(101, [...vets, { ...beside, createdAt: at(0.001) }]))).toBe('soft');
    // The same number retyped on the vet's own scale IS a correction: 4.42 was never there.
    expect(tier(asOf(101, [...vets, { ...beside, source: 'clinic', kg: 4.2 }]))).toBeNull();
  });

  it('CUL-3542: a drop the app asked about can still be confirmed once its high is a year old', () => {
    const r = [h(0, 4.4), h(10, 4.4), h(360, 3.95)];
    expect(tier(asOf(361, r))).toBe('asked');
    const held = asOf(379, r);
    expect(held.unconfirmed?.says).toMatchObject({ latest: { kg: 3.95 }, highBefore: { kg: 4.4, occurredAt: at(0) } });
    expect(held.windowDays).toBeGreaterThanOrEqual(379);
    expect(asOf(381, [...r, h(380, 3.95)]).row).toMatchObject({ tier: 'firm', high: { kg: 4.4 }, low: { kg: 3.95 } });
    // One the app never asked about keeps the window.
    expect(tier(asOf(391, [h(0, 4.4), h(10, 4.4), h(380, 3.95)]))).toBeNull();
  });

  it('a request ends on the second weigh-in that shows no loss, and never comes back by itself', () => {
    const r = [h(0, 4.4), h(10, 4.4), h(20, 3.95)];
    for (const second of [h(30, 4.2), v(30, 4.2)]) { // 4.5% under: inside the line
      for (const day of [31, 200, 380, 900]) expect([day, tier(asOf(day, [...r, second]))]).toEqual([day, null]);
    }
    // Still 5% under, on either scale, answers nothing. The two-scale margin never makes it "no loss".
    expect(tier(asOf(31, [...r, h(30, 4.18)]))).toBe('soft');
    const byVet = [v(0, 4.4), h(20, 3.94)];
    expect(tier(asOf(21, byVet))).toBe('asked');
    for (const second of [h(30, 4.15), h(30, 4.18), v(30, 4.18)]) expect(tier(asOf(31, [...byVet, second]))).not.toBeNull();
    expect(tier(asOf(31, [...byVet, h(30, 4.19)]))).toBeNull();
    // A new low weigh-in may ask again.
    expect(tier(asOf(41, [...r, h(30, 4.2), h(40, 3.95)]))).toBe('asked');
  });

  it('asked from a home weight, it is answered against the vet\'s higher one', () => {
    const r = [h(0, 1.97), h(10, 1.98), v(20, 2.03), h(30, 1.87)];
    expect(tier(asOf(31, r))).toBe('asked');
    expect(tier(asOf(41, [...r, h(40, 1.89)]))).toBe('asked');
    expect(tier(asOf(41, [...r, h(40, 1.94)]))).toBeNull();
  });

  it('a request is answered against the weight it named, one reading or not', () => {
    const r = [h(0, 4.4), h(10, 4.16), h(13, 3.92)];
    expect(asOf(14, r).unconfirmed?.says.highBefore.kg).toBe(4.4);
    expect(tier(asOf(31, [...r, h(30, 4.0)]))).toBe('asked');
    expect(tier(asOf(31, [...r, h(30, 4.2)]))).toBeNull();
    // Confirmed, the warning is regained at the level it was raised from, not the lone reading.
    const sure = [h(0, 4.4), h(10, 4.5), h(17, 4.4), h(24, 4.1), h(31, 4.1)];
    expect(tier(asOf(50, sure))).toBe('soft');
    expect(tier(asOf(50, [...sure, v(45, 4.4)]))).toBeNull();
  });

  it('a warning ends only at its high: one vet reading or two home ones, and part of the way back changes nothing', () => {
    const r = [h(0, 4.4), h(7, 4.4), h(30, 3.95), h(37, 3.95)];
    for (const back of [[h(50, 4.4)], [h(50, 4.39), h(57, 4.39)], [v(50, 4.39)], [h(50, 4.4), h(57, 4.39), h(64, 4.4)], [h(50, 4.2), h(57, 4.2)]]) {
      const s = asOf(70, [...r, ...back]);
      expect([back.map((x) => x.kg), tier(s)]).toEqual([back.map((x) => x.kg), 'firm']);
      // It never prints a drop that is not one.
      expect(s.row!.says.latest.kg).toBeLessThanOrEqual(0.95 * s.row!.says.highBefore.kg);
    }
    for (const back of [[v(50, 4.4)], [h(50, 4.4), h(57, 4.41)]]) {
      for (const day of [70, 300, 380, 900]) expect(tier(asOf(day, [...r, ...back]))).toBeNull();
      // A new low speaks again, and only a new one.
      expect(tier(asOf(70, [...r, ...back, h(65, 3.95)]))).not.toBeNull();
    }
    expect(asOf(70, [...r, h(50, 4.39)])).toMatchObject({ latest: { kg: 4.39 }, row: { says: { latest: { kg: 3.95, occurredAt: at(37) } } } });
  });

  it('a stand-down and a plan end a warning and a request alike', () => {
    for (const r of [[v(0, 4.2), v(20, 3.93), h(30, 3.93)], [h(0, 4.4), h(10, 4.4), h(20, 3.95)]]) {
      expect(tier(asOf(60, r))).not.toBeNull();
      expect(tier(asOf(60, r, { standDowns: [at(40)] }))).toBeNull();
      expect(tier(asOf(60, r, { plans: [{ startedAt: at(40) }] }))).toBeNull();
      expect(tier(asOf(60, r, { plans: [{ startedAt: at(-5), endedAt: at(40) }] }))).toBeNull();
    }
  });

  it('a weight corrected or deleted was never there', () => {
    const wrong = [h(0, 4.4), h(10, 4.4), h(20, 3.4)];
    expect(tier(asOf(30, wrong))).toBe('firm');
    expect(tier(asOf(30, wrong.slice(0, 2)))).toBeNull();
    expect(tier(asOf(30, [...wrong.slice(0, 2), h(20, 4.38)]))).toBeNull();
  });

  it('a puppy asked on the young lines is still confirmed on them after its birthday', () => {
    const born = { dateOfBirth: '2024-02-01' };
    const r = [h(0, 10), h(10, 10), h(25, 9.7)];
    expect(tier(asOf(26, r, born))).toBe('asked');
    expect(tier(asOf(61, r, born))).toBe('asked');
    expect(tier(asOf(61, [...r, h(60, 9.7)], born))).toBe('soft');
    expect(tier(asOf(61, [...r, h(60, 9.9)], born))).toBeNull();
  });

  // docs/clinical-ruling-sheet-2026-10-b.md Q4 W7: the four cases it names, and each scale's mirror.
  it('W7: no vet reading, added or relabelled, lowers a row', () => {
    const home4 = [h(0, 4.2), h(5, 4.19), h(30, 3.95), h(35, 3.94)];
    expect(tier(asOf(50, home4))).toBe('soft');
    expect(tier(asOf(50, [...home4, v(36, 3.96)]))).toBe('soft'); // (1)
    for (const day of [32, 33, 34]) expect(tier(asOf(50, [...home4, v(day, 3.96)]))).toBe('soft');
    expect(tier(asOf(50, home4.map((r) => (r.kg === 3.95 ? { ...r, source: 'clinic' as const, sourceBasis: 'owner' as const } : r))))).toBe('soft'); // (2)
    expect(tier(asOf(50, [v(0, 4.99), v(20, 4.49), h(25, 4.54), h(30, 4.56)]))).toBe('firm'); // (3)
    const plans = [{ startedAt: at(1), recheckAt: at(200), targetLossFrac: 0.1 }];
    const onPlan = [h(80, 3.42), h(85, 3.41)];
    expect(tier(asOf(90, [h(0.9, 4.0), ...onPlan], { plans }))).toBe('firm');
    expect(tier(asOf(90, [h(0.9, 4.0), v(0.95, 4.0), ...onPlan], { plans }))).toBe('firm'); // (4), added beside
    expect(tier(asOf(90, [v(0.9, 4.0, { sourceBasis: 'owner' }), ...onPlan], { plans }))).toBe('firm'); // (4), relabelled
    // A vet reading between the two home ones of a high, or typed in late over an agreeing low.
    expect(tier(asOf(50, [h(0, 4.6), v(5, 4.3), h(10, 4.6), v(30, 4.1)]))).not.toBeNull();
    const late = [h(0, 2.06), h(5, 2.04), h(10, 2.02), v(15, 1.84), v(25, 1.83, { createdAt: at(160) })];
    expect(tier(asOf(161, late))).not.toBeNull();
    expect(tier(asOf(161, [...late, v(70, 1.84)]))).toBe(tier(asOf(161, late)));
  });

  it('W7 mirrored: nor does a home reading between two vet ones', () => {
    for (const kg of [4.4, 4.2, 3.95, 3.8]) {
      expect([kg, tier(asOf(50, [v(0, 4.4), h(10, kg), v(20, 3.95)]))]).toEqual([kg, 'firm']);
      expect([kg, tier(asOf(50, [v(0, 4.4), h(30, kg), v(20, 3.95, { createdAt: at(40) })]))]).toEqual([kg, 'firm']);
    }
  });

  it('a pair is never compared with a high that sits between its two weigh-ins', () => {
    expect(tier(asOf(120, [v(0, 4.71), v(50, 4.96), h(100, 4.6, { createdAt: at(119) })]))).not.toBe('soft');
  });

  it('a loss typed in late is raised like one typed on the day, unless the weight is already regained', () => {
    const late = { createdAt: at(100) };
    const byHome = [h(0, 4.4), h(7, 4.4), h(20, 3.95, late), h(21, 3.95, late)];
    for (const back of [[h(50, 4.4)], [h(50, 4.38), h(57, 4.38)], [v(50, 4.38)]]) expect(tier(asOf(101, [...byHome, ...back]))).toBe('firm');
    for (const back of [[h(50, 4.4), h(57, 4.4)], [v(50, 4.4)]]) expect(tier(asOf(101, [...byHome, ...back]))).toBeNull();
    // Between two vet weights, home readings short of the high do not settle it (Q4 W7).
    expect(tier(asOf(101, [v(0, 4.4), v(20, 3.95, late), h(50, 4.3), h(57, 4.3)]))).toBe('firm');
    // The high typed in late, over a loss a vet has since read as 4.5%: the vet's never hides it.
    const high = [h(30, 4.1), h(37, 4.1), h(0, 4.4, late), h(7, 4.4, late)];
    for (const more of [[], [v(50, 4.2)]]) expect(tier(asOf(101, [...high, ...more]))).toBe('soft');
  });

  // The first adversarial pass's records.
  it('the other scale inside the same minute is the same weigh-in, never its answer', () => {
    for (const s of [-26, 26]) {
      const beside = h(0, 3.74, { occurredAt: new Date(Date.parse(at(210)) + s * 1000).toISOString(), createdAt: new Date(Date.parse(at(210)) + 60_000).toISOString() });
      expect([s, tier(asOf(211, [h(10, 4.4), v(210, 4.4), beside]))]).toEqual([s, 'firm']);
      expect([s, tier(asOf(211, [v(10, 4.4), v(60, 4.38), { ...beside, kg: 3.7 }]))]).toEqual([s, 'firm']);
    }
    // At the very same instant, the high is still the one said.
    const same = asOf(300, [h(0, 4.0), h(108, 5.0, { createdAt: at(200) }), v(108, 4.1, { createdAt: at(230) })]);
    expect(same.row?.says).toMatchObject({ latest: { kg: 4.1 }, highBefore: { kg: 5.0 } });
  });

  it('asked on a home scale, a vet\'s reading that agrees confirms it, in either order', () => {
    const high = [h(0, 4.4), h(7, 4.4)];
    for (const low of [[h(30, 4.1), v(37, 4.0)], [h(30, 4.0), v(37, 4.0)], [v(30, 4.0), h(37, 4.0)], [v(30, 4.0), h(37, 3.95)], [v(30, 4.0), h(37, 4.1)]]) {
      expect([low.map((x) => x.kg), tier(asOf(60, [...high, ...low]))]).toEqual([low.map((x) => x.kg), 'soft']);
    }
    // The vet's weight and a home scale that reads low is still two scales (spec §5.3).
    expect(tier(asOf(60, [v(0, 4.5), h(30, 4.25), h(37, 4.25)]))).toBeNull();
  });

  it('a home reading relabelled as the vet\'s does not end a warning; the vet\'s own does', () => {
    const loss = [h(0, 4.4), h(7, 4.4), h(30, 3.74), h(37, 3.74)];
    expect(tier(asOf(60, [...loss, v(44, 4.4, { sourceBasis: 'owner' })]))).toBe('firm');
    expect(tier(asOf(60, [...loss, v(44, 4.4, { sourceBasis: 'entry' })]))).toBeNull();
  });

  it('a regain dated before the newest low reading ends nothing', () => {
    const r = [h(0, 4.4), h(7, 4.4), h(30, 4.1), h(37, 4.1), h(60, 4.25), v(50, 4.0, { createdAt: at(62) })];
    expect(asOf(63, r).row?.says.latest).toMatchObject({ kg: 4.0, occurredAt: at(50) });
    expect(tier(asOf(70, [...r, h(44, 4.4, { createdAt: at(64) }), h(45, 4.4, { createdAt: at(64) })]))).toBe('soft');
  });

  // The second adversarial pass's records.
  it('an old loss typed in late and already regained never hides a new one', () => {
    const late = { createdAt: at(60) };
    for (const kg of [4.1, 3.85]) {
      for (const day of [91, 300]) {
        expect(tier(asOf(day, [v(0, 4.4), h(50, 4.4), h(57, 4.4), v(30, 4.0, late), h(90, kg)]))).not.toBeNull();
        expect(tier(asOf(day, [v(0, 4.4, late), h(50, 4.4), h(57, 4.4), v(30, 4.0, late), h(90, kg)]))).not.toBeNull();
      }
    }
    expect(tier(asOf(61, [v(0, 4.4), h(50, 4.4), h(57, 4.4), v(30, 4.0, late)]))).toBeNull();
  });

  it('a low home weight seconds before the vet\'s regain still counts, whatever ended there', () => {
    const beside = h(0, 3.74, { occurredAt: new Date(Date.parse(at(210)) - 26_000).toISOString(), createdAt: new Date(Date.parse(at(210)) + 14_000).toISOString() });
    for (const before of [[h(0, 4.4), h(7, 4.4), h(30, 4.0), h(37, 4.0)], [v(0, 4.4), v(30, 4.0)]]) {
      expect(tier(asOf(211, [...before, v(210, 4.4), beside]))).toBe('firm');
    }
  });

  it('a home high typed in late is held beside an equal vet one', () => {
    const r = [h(60, 7.3), h(67, 7.3), h(28, 8, { createdAt: at(100) }), h(30, 8, { createdAt: at(100) }), h(450, 7.1), h(460, 7.1)];
    for (const more of [[], [v(33, 8)]]) expect(tier(asOf(461, [...r, ...more]))).toBe('firm');
  });

  it('a warning raised and regained leaves no less than one that never was', () => {
    const r = [h(0, 4.4), h(7, 4.4), h(30, 3.95), v(60, 4.4), h(70, 3.95)];
    expect(tier(asOf(71, r))).toBe('firm');
    expect(tier(asOf(71, [...r, v(28, 3.95)]))).toBe('firm');
    const s = [h(40, 4.4), h(50, 3.96), v(60, 4.4), h(70, 3.92)];
    for (const more of [[], [v(48, 3.92)]]) expect(tier(asOf(71, [...s, ...more]))).toBe('soft');
  });

  it('a request held past a year is not made a warning by a loss that ended before it', () => {
    const r = [v(0, 4.16), v(43, 3.74), h(101, 4.16), h(149, 4.2), h(164, 3.74)];
    const now = Date.parse('2022-02-05T00:00:00Z') - Date.parse('2020-01-16T00:00:00Z');
    expect(tier(asOf(now / 86_400_000, r))).toBe('asked');
  });

  it('getting back to a lower high never closes the door on a higher one typed in later', () => {
    const r = [v(3, 4.31), v(33, 4.0), h(133, 4.31), h(363, 3.74), h(366, 4.31), h(396, 4.4), h(163, 4.4, { createdAt: at(463) })];
    expect(asOf(464, r).row).toMatchObject({ high: { kg: 4.4 }, says: { latest: { kg: 3.74 } } });
  });

  it('after a stand-down, a low typed in late never prints a drop from its own weight', () => {
    const s = asOf(361, [h(30, 7.84), h(160, 7.2), h(60, 7.2, { createdAt: at(360) })], { standDowns: [at(142)] });
    expect(s.unconfirmed?.says ?? s.row?.says).toMatchObject({ latest: { kg: 7.2 }, highBefore: { kg: 7.84 } });
  });

  it('at a stand-down, a vet reading before or after the home one leaves the home level standing', () => {
    const r = [h(2, 4.1), h(9.8, 4.1), h(30, 3.85), h(37, 3.85)];
    const standDowns = [at(10)];
    for (const more of [[], [v(9.5, 4.0)], [v(9.9, 4.0)]]) expect(tier(asOf(40, [...r, ...more], { standDowns }))).toBe('soft');
  });

  it('"different scales" is said of the two weights the row names', () => {
    expect(asOf(241, [h(30, 8), v(40, 6.8), h(240, 7.56)]).row).toMatchObject({ mixedInstruments: false, says: { latest: { kg: 7.56 } } });
    expect(asOf(10, [h(3, 8), h(6, 6.8), v(9, 7.12)]).row).toMatchObject({ mixedInstruments: true, says: { latest: { kg: 7.12 } } });
  });

  // The property the ruling is: one more weigh-in, typed last, takes a warning or a request away
  // only when it is an answer. The check below is written from the ruling, not from the code.
  it('property: a new weigh-in only ever lowers what was said by answering it', () => {
    const rand = lcg(3547);
    const rank = (s: ReturnType<typeof asOf>) => ({ firm: 3, soft: 2, asked: 1, none: 0 })[tier(s) ?? 'none'];
    let [ended, stood] = [0, 0];
    for (let n = 0; n < 1500; n++) {
      const base = [2, 4.4, 4.4, 12, 30][n % 5];
      let [level, day] = [base, 0];
      const record: WeightReading[] = Array.from({ length: 3 + Math.floor(rand() * 7) }, () => {
        if (rand() < 0.4) level = base * [1, 1, 0.97, 0.93, 0.9, 0.85][Math.floor(rand() * 6)];
        day += 1 + Math.floor(rand() * 150);
        return h(day, Math.round(level * (0.98 + rand() * 0.04) * 100) / 100, { source: rand() < 0.4 ? 'clinic' : 'home_scale' });
      });
      for (let k = 2; k <= record.length; k++) {
        const y = record[k - 1];
        const d = (Date.parse(y.occurredAt) - D0) / 86_400_000;
        const before = asOf(d - 0.5, record.slice(0, k - 1));
        const after = asOf(d, record.slice(0, k));
        if (rank(before) === 0) continue;
        if (rank(after) >= rank(before)) {
          stood++;
          continue;
        }
        ended++;
        if (before.row) {
          expect([n, k, y.kg >= before.row.high.kg]).toEqual([n, k, true]);
          expect([n, k, y.source === 'clinic' || record[k - 2].kg >= before.row.high.kg]).toEqual([n, k, true]);
        } else {
          expect([n, k, y.kg > before.unconfirmed!.says.latest.kg]).toEqual([n, k, true]);
        }
      }
    }
    expect(ended).toBeGreaterThan(50);
    expect(stood).toBeGreaterThan(1000);
  });
});
