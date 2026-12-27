import { act, render } from '@testing-library/react-native';
import { Animated, Image, StyleSheet, View } from 'react-native';
import { OpeningFilm, openingSeatsFor } from './OpeningFilm';
import { endHandover, openingHandover } from './openingHandover';
import { LAYERS, openingFilm, type OpeningEnd, type OpeningKind } from './openingMotion';

jest.mock('../../lib/storage', () => ({}));
let mockActive = true;
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => mockActive }));

const SEATS = openingSeatsFor({
  frame: { width: 393, height: 852 },
  rail: null,
  column: { width: 393, gutters: { left: 0, right: 0 } },
  safeBottom: 34,
});
const HIDDEN = { includeHiddenElements: true } as const;
const read = (v: unknown): number => (v as { __getValue: () => number }).__getValue();
const app = () => [openingHandover.plus, openingHandover.dot, openingHandover.tabInk].map(read);

// Every timing is recorded and finished by hand, so a test says when a stretch ends.
interface Played { value: Animated.Value; toValue: number; duration: number; easing: (x: number) => number; useNativeDriver: boolean }
let played: Played[] = [];
let ends: (() => void)[] = [];
let stops = 0;

beforeEach(() => {
  jest.useFakeTimers();
  mockActive = true;
  played = [];
  ends = [];
  stops = 0;
  const fake = (): Animated.CompositeAnimation => ({
    start: (cb?: (r: { finished: boolean }) => void) => { ends.push(() => cb?.({ finished: true })); },
    stop: () => { stops += 1; },
    reset: () => {},
  }) as unknown as Animated.CompositeAnimation;
  jest.spyOn(Animated, 'timing').mockImplementation(((value: Animated.Value, config: Omit<Played, 'value'>) => {
    played.push({ value, ...config });
    return fake();
  }) as unknown as typeof Animated.timing);
  jest.spyOn(Animated, 'parallel').mockImplementation((() => fake()) as unknown as typeof Animated.parallel);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  endHandover();
});

const finishStretch = () => act(() => { ends.pop()?.(); });
const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

describe('OpeningFilm', () => {
  it('hides the app\'s + and dot before its first frame, and draws every layer', () => {
    const view = render(<OpeningFilm kind="long" seats={SEATS} onDone={jest.fn()} />);
    expect(app()).toEqual([0, 0, 0]);
    for (const layer of LAYERS) expect(view.getByTestId(`opening-${layer}`, HIDDEN)).toBeTruthy();
    expect(view.UNSAFE_getAllByType(Image)).toHaveLength(1);
  });

  it('takes no touch and is hidden from assistive tech', () => {
    const view = render(<OpeningFilm kind="long" seats={SEATS} onDone={jest.fn()} />);
    const root = view.getByTestId('opening-film', HIDDEN);
    expect(root.props.pointerEvents).toBe('none');
    expect(root.props.accessibilityElementsHidden).toBe(true);
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('animates only transform and opacity', () => {
    const view = render(<OpeningFilm kind="long" seats={SEATS} onDone={jest.fn()} />);
    const root = view.getByTestId('opening-film', HIDDEN);
    const animated = root.findAll((n: { type: unknown }) => n.type === Animated.View);
    expect(animated.length).toBeGreaterThanOrEqual(LAYERS.length);
    for (const node of animated) {
      const { opacity: _o, transform: _t, ...rest } = StyleSheet.flatten(node.props.style) as Record<string, unknown>;
      Object.values(rest).forEach((v) => expect(typeof v).not.toBe('object'));
    }
  });

  it.each(['long', 'short', 'reduced'] as OpeningKind[])('%s: one straight clock on the native driver, the app\'s pieces beside it', (kind) => {
    render(<OpeningFilm kind={kind} seats={SEATS} onDone={jest.fn()} />);
    wait(0);
    const film = openingFilm(kind, SEATS);
    expect(played.every((p) => p.useNativeDriver && p.duration === film.dur)).toBe(true);
    const [clock, ...pieces] = played;
    expect(clock.toValue).toBe(film.dur);
    expect(clock.easing(0.37)).toBeCloseTo(0.37);
    const plus = pieces.find((p) => p.value === openingHandover.plus);
    expect([plus?.easing(0), plus?.easing(1)]).toEqual([0, 1]);
    expect(pieces.some((p) => p.value === openingHandover.house)).toBe(kind === 'long');
  });

  it('a slow phone: to the finished logo, a wait, then the rest', () => {
    const onDone = jest.fn();
    render(<OpeningFilm kind="long" seats={SEATS} holdFor={2400} onDone={onDone} />);
    wait(0);
    expect(played.map((p) => [p.toValue, p.duration])).toEqual([[1500, 1500]]);
    finishStretch();
    wait(2399);
    expect(played).toHaveLength(1);
    wait(1);
    expect(played[1]).toMatchObject({ toValue: 3300, duration: 1800 });
    // The app's pieces read the film from where it waited.
    const dot = played.find((p) => p.value === openingHandover.dot);
    const { downAt } = openingFilm('long', SEATS);
    expect(dot?.easing((downAt - 1500) / 1800)).toBe(0);
    expect(dot?.easing((downAt + 30 - 1500) / 1800)).toBe(1);
    finishStretch();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(app()).toEqual([1, 1, 1]);
  });

  it('turns the clock dark as the night leaves it', () => {
    const onClockDark = jest.fn();
    render(<OpeningFilm kind="long" seats={SEATS} leadIn={400} onClockDark={onClockDark} onDone={jest.fn()} />);
    const { clockAt } = openingFilm('long', SEATS);
    wait(400);
    wait(clockAt - 1);
    expect(onClockDark).not.toHaveBeenCalled();
    wait(1);
    expect(onClockDark).toHaveBeenCalledTimes(1);
  });

  it('ten in a row leave nothing behind', () => {
    const onDone = jest.fn();
    const film = (key: number) => <View><OpeningFilm key={key} kind="short" seats={SEATS} onDone={onDone} /></View>;
    const view = render(film(0));
    for (let i = 1; i <= 10; i += 1) {
      wait(0);
      finishStretch();
      expect(app()).toEqual([1, 1, 1]);
      view.rerender(film(i));
      expect(app()).toEqual([0, 0, 0]);
      expect(view.getAllByTestId('opening-film', HIDDEN)).toHaveLength(1);
    }
    expect(onDone).toHaveBeenCalledTimes(10);
    view.unmount();
    expect(app()).toEqual([1, 1, 1]);
  });

  it('unmounted mid film: it stops, both are back, and nothing calls after it', () => {
    const onDone = jest.fn();
    const onClockDark = jest.fn();
    const view = render(<OpeningFilm kind="long" seats={SEATS} onClockDark={onClockDark} onDone={onDone} />);
    wait(500);
    view.unmount();
    expect(stops).toBe(1);
    expect(app()).toEqual([1, 1, 1]);
    wait(5000);
    expect(onDone).not.toHaveBeenCalled();
    expect(onClockDark).not.toHaveBeenCalled();
  });

  it('the app left mid film: it is over, never paused', () => {
    const onDone = jest.fn();
    const view = render(<OpeningFilm kind="long" seats={SEATS} onDone={onDone} />);
    wait(500);
    mockActive = false;
    // A new prop gets it past memo; on a device the hook's own state does.
    view.rerender(<OpeningFilm kind="long" seats={SEATS} onClockDark={jest.fn()} onDone={onDone} />);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(app()).toEqual([1, 1, 1]);
  });

  it('told late where it ends, it waits on the finished logo and goes on from there', () => {
    const onHold = jest.fn();
    const film = (end: OpeningEnd | null) => <OpeningFilm kind="long" seats={SEATS} end={end} onHold={onHold} onDone={jest.fn()} />;
    const view = render(film(null));
    wait(0);
    expect(played.map((p) => p.toValue)).toEqual([1500]);
    finishStretch();
    expect(onHold).toHaveBeenCalledTimes(1);
    wait(60_000);
    expect(played).toHaveLength(1);
    view.rerender(film({ to: 'home' }));
    expect(played[1]).toMatchObject({ toValue: 3300, duration: 1800 });
    view.rerender(film({ to: 'home' }));
    expect(played.filter((p) => p.toValue === 3300)).toHaveLength(1);
  });

  it('told mid way, it still changes only at the finished logo', () => {
    const film = (end: OpeningEnd | null) => <OpeningFilm kind="short" seats={SEATS} end={end} onDone={jest.fn()} />;
    const view = render(film(null));
    wait(100);
    view.rerender(film({ to: 'fade' }));
    expect(played.map((p) => p.toValue)).toEqual([240]);
    finishStretch();
    expect(played[1].toValue).toBe(openingFilm('short', SEATS, { to: 'fade' }).dur);
  });

  it('ending on the welcome screen it plays that screen\'s pieces and not the tab bar\'s', () => {
    const end: OpeningEnd = { to: 'welcome', mark: { x: 110, y: 180, size: 173 }, late: false };
    render(<OpeningFilm kind="long" seats={SEATS} end={end} onDone={jest.fn()} />);
    wait(0);
    const { mark, word, way } = openingHandover;
    expect(played.slice(1).map((p) => p.value)).toEqual([mark, word, way]);
    expect(played.every((p) => p.toValue === 1 || p.toValue === 2300)).toBe(true);
  });
});
