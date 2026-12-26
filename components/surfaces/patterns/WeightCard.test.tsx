// The v2 weight card (CUL-1067) against §04 option A and its acceptance criteria: x by
// date, the fixed band, no fill, the n = 1 and n = 2 states, the delta spoken with its
// (gated) caveat, and the 4.6 kg fixture's 0.2 kg reading as a SMALL move — asserted off
// the rendered dot positions against the band, never off a number restated here.

jest.mock('../../../hooks/useReducedMotion', () => ({ useReducedMotion: jest.fn(() => false) }));
jest.mock('../../../hooks/useAppActive', () => ({ useAppActive: jest.fn(() => true) }));
// lib/weight and lib/dayEvents reach lib/supabase (a fail-fast env check under jest) through
// lib/sync; stubbed the way every sibling component suite stubs them.
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../../lib/sync', () => ({
  syncPendingEvents: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
  syncPendingFeedingArrangements: jest.fn(),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

import { configure, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { WeightCard } from './WeightCard';
import { LABEL_ROOM, WeightDots } from '../../charts/WeightDots';
import { HOME_SCALE_CAVEAT } from '../../../lib/chartCopy';
import { theme } from '../../../constants/theme';
import { useUiStore } from '../../../store/uiStore';

configure({ defaultIncludeHiddenElements: true });

const flat = (style: unknown): Record<string, number> => StyleSheet.flatten(style as never) as Record<string, number>;
// Instants built from LOCAL calendar components (C-29): the card names a reading's LOCAL
// date, so a UTC literal would read "Jul 2" in Honolulu and "Jul 3" in Kiritimati.
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 8, 0).toISOString();
const r = (weightKg: number, occurredAt: string) => ({ weightKg, occurredAt });
const PLOT_HEIGHT = 96;

function measured(ui: React.ReactElement, width = 340) {
  const api = render(ui);
  fireEvent(api.getByTestId('weight-plot'), 'layout', { nativeEvent: { layout: { width, height: PLOT_HEIGHT } } });
  return api;
}

// The mock's fixture: 4.6 kg falling to 4.4 over six readings, Jul 3 → Sep 12.
const SIX = [
  r(4.6, at(2026, 7, 3)),
  r(4.6, at(2026, 7, 20)),
  r(4.5, at(2026, 8, 4)),
  r(4.5, at(2026, 8, 18)),
  r(4.4, at(2026, 9, 1)),
  r(4.4, at(2026, 9, 12)),
];

describe('WeightCard (Design v2)', () => {
  // The clock is PINNED rather than the fixture anchored (C-29, CUL-832). The delta line
  // names its first reading's date, and formatWeightDate adds the year only when that date
  // is outside the current year, so from 2027-01-01 every "since Jul 3" below would have
  // read "since Jul 3, 2026" (found by a skewed-clock run). A fixture anchored to Date.now()
  // would straddle New Year every January instead. Only Date is faked; timers stay real,
  // so the draw-in animation is untouched.
  beforeAll(() => {
    jest.useFakeTimers({
      doNotFake: [
        'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
        'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
        'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
      ],
    });
    jest.setSystemTime(new Date(2026, 8, 24, 12, 0));
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it('six readings: dots by date, the band, the delta spoken, the drawn count in the header', () => {
    const { getByTestId, getByText } = measured(<WeightCard readings={SIX} readingCount={6} petName="Nyx" petId="p1" />);
    expect(getByTestId('weight-card-header').props.children).toBe('Weight · 6 readings');
    // x BY DATE, not by index: Jul 3 → Jul 20 is 17 of 71 days, so the second dot sits at
    // ~24 % of the plot, not at 1/5 of it.
    const plotW = 340 - 40;
    // Dot CENTRES (the last dot is drawn larger, so its `left` is not its position).
    const cx = (i: number) => {
      const st = flat(getByTestId(`weight-dot-${i}`).props.style);
      return st.left + st.width / 2;
    };
    expect((cx(1) - cx(0)) / (cx(5) - cx(0))).toBeCloseTo(17 / 71, 2);
    // The first dot is inset by the last dot's radius, so it is never half off the card.
    expect(cx(5) - cx(0)).toBeCloseTo(plotW - 4, 0);
    // The band's edges are drawn and labelled.
    expect(getByTestId('weight-edge-hi').props.children).toBe('+10%');
    expect(getByTestId('weight-edge-lo').props.children).toBe('−10%');
    // The delta, in the display unit, and NO caveat (PMD-3 as GC-7 ruled it, CUL-1553):
    // these readings only ever fell, so the move is a direction, never a scale's wobble —
    // and 0.2 kg is not strictly under the scale's 0.2 kg either.
    expect(getByTestId('weight-card-delta').props.children).toBe('Down 0.4 lbs (4%) since Jul 3');
    expect(getByText('Log a weigh-in')).toBeTruthy();
  });

  it("the 4.6 kg fixture's 0.2 kg reads as a SMALL move: the dots' height against the band", () => {
    const { getByTestId } = measured(<WeightCard readings={SIX} readingCount={6} petId="p1" />);
    const cy = (i: number) => {
      const st = flat(getByTestId(`weight-dot-${i}`).props.style);
      return st.top + st.height / 2;
    };
    const y0 = cy(0);
    const y5 = cy(5);
    // The band is ±10 % of the first reading, so a 4.3 % fall is ~22 % of the band's
    // height — a visible step, nowhere near a cliff. Both bounds are asserted so the
    // test cannot pass on a flat line either.
    const moveFrac = (y5 - y0) / PLOT_HEIGHT;
    expect(moveFrac).toBeGreaterThan(0.1);
    expect(moveFrac).toBeLessThan(0.3);
    // And the first reading sits on the band's centre line (below the label room).
    expect(y0).toBeCloseTo(LABEL_ROOM + PLOT_HEIGHT / 2, 0);
  });

  it('no fill: no area node in the tree', () => {
    const { queryByTestId } = measured(<WeightCard readings={SIX} readingCount={6} petId="p1" />);
    expect(queryByTestId('weight-fill')).toBeNull();
    expect(queryByTestId('weight-area')).toBeNull();
  });

  it('n = 1: the number and its date, the note, no band; the door is "Add ›" into the weigh-in (§04)', () => {
    (router.push as jest.Mock).mockClear();
    const { getByTestId, queryByTestId, getByLabelText } = render(<WeightCard readings={[r(4.6, at(2026, 9, 12))]} readingCount={1} petId="p1" />);
    expect(getByTestId('weight-card-header').props.children).toBe('Weight · 1 reading');
    expect(getByTestId('weight-card-door').props.accessibilityLabel).toBe('Add a second reading');
    fireEvent.press(getByTestId('weight-card-door'));
    expect(router.push).not.toHaveBeenCalled();
    expect(useUiStore.getState().logSheet).toEqual({ initialType: 'weight_check', veil: 'own' });
    useUiStore.setState({ logSheet: null });
    fireEvent.press(getByLabelText('Log a weigh-in for your pet'));
    expect(router.push).not.toHaveBeenCalled();
    expect(useUiStore.getState().logSheet).toEqual({ initialType: 'weight_check', veil: 'own' });
    useUiStore.setState({ logSheet: null });
    expect(getByTestId('weight-number-value').props.children).toBe('10.1 lbs');
    expect(getByTestId('weight-card-note').props.children).toBe('One reading is a number, not a line. The second one draws the band.');
    expect(queryByTestId('weight-plot')).toBeNull();
    expect(queryByTestId('weight-card-delta')).toBeNull();
  });

  it('past two readings the caveat is withheld, even on a scatter around the start (CUL-1557)', () => {
    const wobble = [r(4.6, at(2026, 7, 3)), r(4.66, at(2026, 7, 20)), r(4.54, at(2026, 8, 4)), r(4.66, at(2026, 8, 18)), r(4.54, at(2026, 9, 1))];
    const { getByTestId } = measured(<WeightCard readings={wobble} readingCount={5} petId="p1" />);
    expect(getByTestId('weight-card-delta').props.children).toBe('Down 0.1 lbs (1%) since Jul 3');
  });

  it('a steady fall states its run and never prints the caveat', () => {
    const fall = [r(4.6, at(2026, 7, 3)), r(4.58, at(2026, 7, 20)), r(4.56, at(2026, 8, 4)), r(4.54, at(2026, 8, 18)), r(4.52, at(2026, 9, 1))];
    const { getByTestId } = measured(<WeightCard readings={fall} readingCount={5} petId="p1" />);
    const line = getByTestId('weight-card-delta').props.children as string;
    expect(line).toMatch(/· lower at each of the last 4 readings$/);
    expect(line).not.toContain('home scale');
  });

  it('n = 2: the pair on the same fixed band, the delta spoken', () => {
    const { getByTestId } = measured(
      <WeightCard readings={[r(4.6, at(2026, 8, 26)), r(4.5, at(2026, 9, 12))]} readingCount={2} petId="p1" />,
    );
    expect(getByTestId('weight-dot-0')).toBeTruthy();
    expect(getByTestId('weight-dot-1')).toBeTruthy();
    expect(getByTestId('weight-edge-hi')).toBeTruthy();
    expect(getByTestId('weight-card-delta').props.children).toBe(`Down 0.2 lbs (2%) since Aug 26 · ${HOME_SCALE_CAVEAT}`);
  });

  it('past the noise bound the delta prints alone — a loss is never softened (Dr. Chen)', () => {
    const { getByTestId } = measured(
      <WeightCard readings={[r(5.0, at(2026, 7, 3)), r(4.2, at(2026, 9, 12))]} readingCount={2} petId="p1" />,
    );
    const line = getByTestId('weight-card-delta').props.children as string;
    // 5.0 kg → 11.0 lbs, 4.2 kg → 9.3 lbs: the delta is over the DISPLAYED numbers.
    expect(line).toMatch(/^Down 1\.7 lbs \(16%\) since Jul 3$/);
    expect(line).not.toContain('home scale');
  });

  it('the caveat has an ABSOLUTE bound on the stored kilograms: a 70 kg dog down 5 % is 7.7 lbs, and no scale wobbles that', () => {
    const { getByTestId } = measured(<WeightCard readings={[r(70, at(2026, 7, 3)), r(66.5, at(2026, 9, 12))]} readingCount={2} petId="p1" />);
    const line = getByTestId('weight-card-delta').props.children as string;
    expect(line).toBe('Down 7.7 lbs (5%) since Jul 3');
    expect(line).not.toContain('home scale');
  });

  it('a 300 g kitten down 20 g is spoken as a loss with its percentage, never "No change", never the caveat', () => {
    // The percentage is the STORED move (20 g of 300 g, 7 %), never the rounded pounds' (0.7 → 0.6
    // lbs read 14 %). The app rounds pounds to 0.1 upstream, so the
    // move survives display precision on this path; the sub-precision branch is pinned in
    // lib/chartCopy.test.ts. What the card must never do is print "No change" or the
    // scale caveat beside a 7 % loss in a fading kitten.
    const { getByTestId } = measured(<WeightCard readings={[r(0.3, at(2026, 7, 3)), r(0.28, at(2026, 9, 12))]} readingCount={2} petId="p1" />);
    const line = getByTestId('weight-card-delta').props.children as string;
    expect(line).toMatch(/^Down 0\.1 lbs \(7%\) since Jul 3$/);
    expect(line).not.toContain('No change');
    expect(line).not.toContain('home scale');
  });

  it('the dots are neutral grey — never the accent, never the rose', () => {
    const { getByTestId } = measured(<WeightCard readings={SIX} readingCount={6} petId="p1" />);
    const bg = flat(getByTestId('weight-dot-0').props.style).backgroundColor as unknown as string;
    expect(bg).not.toBe(theme.colorAccent);
    expect(bg).not.toBe(theme.colorEventSymptom);
  });

  it('at one instant the delta reads to the entry made last (CUL-3378)', () => {
    const when = at(2026, 9, 12);
    const readings = [
      { ...r(4.45, at(2026, 8, 1)), createdAt: at(2026, 8, 1) },
      { ...r(3.72, when), createdAt: at(2026, 9, 14) },
      { ...r(4.4, when), createdAt: at(2026, 9, 13) },
    ];
    const { getByTestId } = render(<WeightCard readings={readings} readingCount={3} petId="p1" />);
    expect(getByTestId('weight-card-delta')).toHaveTextContent(/1\.6/);
  });

  it('a weight corrected in its minute: the header counts one, the door opens both (CUL-3380)', () => {
    const { getByTestId, getByText } = render(
      <WeightCard readings={[r(3.72, at(2026, 9, 12))]} readingCount={2} countedCount={1} petId="p1" />,
    );
    expect(getByTestId('weight-card-header')).toHaveTextContent('Weight · 1 reading');
    expect(getByText('All 2')).toBeTruthy();
  });

  it('empty: the invitation to weigh, no door, the action', () => {
    const { getByText, queryByTestId } = render(<WeightCard readings={[]} readingCount={0} petName="Nyx" petId="p1" />);
    expect(getByText(/no weigh-ins logged yet/i)).toBeTruthy();
    expect(queryByTestId('weight-card-door')).toBeNull();
    expect(getByText('Log a weigh-in')).toBeTruthy();
  });

  it('one population: the header counts the drawn readings and names the record beside them; the door opens the history scoped to the card\'s pet (GC-7, CUL-223, CUL-574)', () => {
    const { getByTestId } = measured(<WeightCard readings={SIX} readingCount={20} petId="pet-x" />);
    expect(getByTestId('weight-card-header').props.children).toBe('Weight · last 6 of 20 readings');
    expect(getByTestId('weight-card-door').props.accessibilityLabel).toBe('All 20 readings');
    fireEvent.press(getByTestId('weight-card-door'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/weight-history', params: { petId: 'pet-x' } });
  });

  // CUL-1223 (BRK-12): the card's only caller now asks for the draw; it draws once per PET
  // (the identity), so a re-read never replays and a pet switch draws the new pet's dots.
  it('hands the dots a per-pet draw identity', () => {
    const readings = [r(4.6, at(2026, 9, 1)), r(4.7, at(2026, 9, 12))];
    const api = render(<WeightCard readings={readings} readingCount={2} petId="p1" drawIn />);
    const props = api.UNSAFE_getByType(WeightDots).props as { drawIn?: boolean; identity?: string };
    expect(props.drawIn).toBe(true);
    expect(props.identity).toBe('weight:p1');
  });
});
