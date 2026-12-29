import { createRef, Profiler, useCallback, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, StyleSheet } from 'react-native';
import { at, CHAPTER_INPUT, factsOf, fixtureFacts, LOOK_DAYS, mealDays, TODAY } from '../../lib/__fixtures__/recordPage';
import { recordChaptersOf } from '../../lib/recordChapters';
import { recordViewsOf } from '../../lib/recordViews';
import { recordWeeksOf } from '../../lib/recordWeeks';
import { lbsToKg } from '../../lib/weightUnits';
import type { RecordChartInput } from '../../lib/recordChart';
import { CHAPTER_REST, RecordChart, type RecordChartHandle } from './RecordChart';

let mockReduced = false;
/** Read once per render of the chart, so it counts them. */
const mockRenders = jest.fn();
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => { mockRenders(); return mockReduced; } }));

const facts = fixtureFacts();
const long = factsOf(mealDays('2025-01-20', TODAY), TODAY);
const WIDTHS = [288, 358];

function inputFor(key: string, of = facts): RecordChartInput {
  const views = recordViewsOf(of, TODAY);
  return {
    facts: of, views, view: views.find((v) => v.key === key)!, today: TODAY,
    weeks: recordWeeksOf(of, TODAY), chapters: recordChaptersOf(of, CHAPTER_INPUT, TODAY), visitDays: CHAPTER_INPUT.examDays,
    weighIns: ['2026-06-15', '2026-11-14'].map((d, i) => ({ occurredAt: at(d, 12).toISOString(), weightKg: lbsToKg(9.7 - i) })),
    looks: LOOK_DAYS.map((d) => ({ eventId: d, localDay: d, createdAt: `${d}T12:00:00Z`, outcome: 'observed' as const, words: ['hiding'], vocabVersion: 1 })),
    lookPet: { species: 'cat' }, medicineNames: new Map(),
  };
}

const chart = () => screen.getByTestId('record-chart');
/** A finger: the responder events RN sends, with the touch history PanResponder measures from. */
let last = 0;
function touch(x: number, start: number, t: number) {
  const bank = { touchActive: true, startPageX: start, startPageY: 50, startTimeStamp: 1, currentPageX: x, currentPageY: 50, currentTimeStamp: t, previousPageX: last, previousPageY: 50, previousTimeStamp: t - 1 };
  return {
    nativeEvent: { locationX: x, locationY: 50, pageX: x, pageY: 50, touches: [], changedTouches: [], timestamp: t },
    touchHistory: { touchBank: [bank], numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: t },
  };
}
const down = (x: number) => {
  last = x;
  act(() => {
    fireEvent(chart(), 'startShouldSetResponder', touch(x, x, 1));
    fireEvent(chart(), 'responderGrant', touch(x, x, 1));
  });
};
let clock = 1;
const move = (from: number, to: number) => act(() => { fireEvent(chart(), 'responderMove', touch(to, from, (clock += 10))); last = to; });
const up = (from: number, to: number) => act(() => { fireEvent(chart(), 'responderRelease', touch(to, from, (clock += 10))); });
const marks = (id: string) => screen.queryAllByTestId(id, { includeHiddenElements: true });
/** Where a native value stands. The moved views are never rendered again, so their rendered
 *  style is stale by design; the value the native side was handed is what is on screen. */
type Node = { __getValue: () => number };
const styleOf = (id: string): Record<string, unknown>[] =>
  screen.UNSAFE_getAllByProps({ testID: id })
    .map((el) => StyleSheet.flatten(el.props.style) as Record<string, unknown>)
    .filter((flat) => [flat?.opacity, (flat?.transform as { translateX: unknown }[] | undefined)?.[0]?.translateX].some((v) => typeof (v as Node)?.__getValue === 'function'));
const translateOf = (id: string): number => ((styleOf(id)[0].transform as { translateX: Node }[])[0].translateX).__getValue();
const lit = (): number[] => {
  const each = styleOf('record-chart-chapter').map((flat) => flat.opacity as Node);
  return [...new Set(each)].map((o) => o.__getValue());
};

beforeEach(() => { mockReduced = false; clock = 1; jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe.each(WIDTHS)('every view renders at %i', (width) => {
  const DRAWS: [string, string][] = [
    ['all', 'record-chart-symptom'], ['all', 'record-chart-meals'], ['all', 'record-chart-treats'], ['vomit', 'record-chart-symptom'],
    ['cough_sneeze', 'record-chart-symptom'], ['noticed', 'record-chart-words'], ['weight', 'record-chart-weight-dots'],
    ['weight', 'record-chart-weight-line'], ['eating', 'record-chart-meals'], ['medicine', 'record-chart-doses'],
  ];
  it.each(DRAWS)('%s draws %s, the hatch, the visits and the chapters', (key, id) => {
    const input = inputFor(key);
    render(<RecordChart input={input} width={width} />);
    expect(marks(id).length).toBeGreaterThan(0);
    expect(marks('record-chart-hatch')).toHaveLength(input.weeks.filter((w) => w.hatched).length);
    expect(marks('record-chart-visits')).toHaveLength(1);
    expect(marks('record-chart-band')).toHaveLength(input.chapters.length);
    expect(StyleSheet.flatten(chart().props.style).width).toBe(width);
  });
});

it('one weigh in is a dot and no line; none is a ring', () => {
  const input = inputFor('weight');
  const view = render(<RecordChart input={{ ...input, weighIns: input.weighIns.slice(1) }} width={358} />);
  expect(marks('record-chart-weight-dots')).toHaveLength(1);
  expect(marks('record-chart-weight-line')).toHaveLength(0);
  view.rerender(<RecordChart input={{ ...input, weighIns: [] }} width={358} />);
  expect(marks('record-chart-weight-dots')).toHaveLength(0);
  expect(marks('record-chart-weight-ring')).toHaveLength(1);
});

describe('the drag', () => {
  it('reports each day, moves the marker, relights the chapter, and commits nothing', () => {
    const commits = jest.fn();
    const onDay = jest.fn();
    const onSettle = jest.fn();
    render(
      <Profiler id="chart" onRender={commits}>
        <RecordChart input={inputFor('vomit')} width={358} onDay={onDay} onSettle={onSettle} />
      </Profiler>,
    );
    expect(lit()[lit().length - 1]).toBe(1);
    down(300);
    commits.mockClear();
    for (let x = 290; x >= 40; x -= 10) move(300, x);
    expect(commits).not.toHaveBeenCalled();
    expect(onDay.mock.calls.length).toBeGreaterThan(20);
    const days = onDay.mock.calls.map(([d]) => d as string);
    expect(days).toEqual([...days].sort().reverse());
    expect(onSettle).not.toHaveBeenCalled();
    up(300, 40);
    // Not vacuous: the settle is a commit the same Profiler sees.
    expect(commits).toHaveBeenCalled();
    expect(onSettle.mock.calls).toEqual([[days[days.length - 1], 'drag']]);
    expect(lit()[0]).toBe(1);
    expect(lit().slice(1).every((o) => o === CHAPTER_REST)).toBe(true);
  });

  it('a page that keeps the day in its own state does not draw the chart again', () => {
    const input = inputFor('vomit');
    const days: string[] = [];
    function Page() {
      const [day, setDay] = useState(TODAY);
      const onDay = useCallback((d: string) => setDay(d), []);
      days.push(day);
      return <RecordChart input={input} width={358} onDay={onDay} />;
    }
    render(<Page />);
    down(300);
    mockRenders.mockClear();
    for (let x = 290; x >= 200; x -= 10) move(300, x);
    expect(new Set(days).size).toBeGreaterThan(8);
    expect(mockRenders).not.toHaveBeenCalled();
    up(300, 200);
    expect(mockRenders).toHaveBeenCalled();
  });

  it('a new row landing mid slide leaves the strip and the finger where they are', () => {
    const input = inputFor('eating', long);
    const view = render(<RecordChart input={input} width={358} />);
    down(200);
    move(200, 5);
    act(() => { jest.advanceTimersByTime(500); });
    const [strip, marker] = [translateOf('record-chart-strip'), translateOf('record-chart-marker')];
    view.rerender(<RecordChart input={{ ...input }} width={358} />);
    expect(translateOf('record-chart-strip')).toBeCloseTo(strip);
    expect(translateOf('record-chart-marker')).toBeCloseTo(marker);
  });

  it('a tap goes to its week’s last day', () => {
    const onDay = jest.fn();
    const onSettle = jest.fn();
    render(<RecordChart input={inputFor('vomit')} width={358} onDay={onDay} onSettle={onSettle} />);
    down(100);
    up(100, 100);
    const day = onSettle.mock.calls[0][0] as string;
    expect(new Date(`${day}T12:00:00`).getDay()).toBe(6);
    expect(onDay).toHaveBeenCalledWith(day);
  });

  it('a long record keeps sliding while the finger rests at its edge', () => {
    const onDay = jest.fn();
    render(<RecordChart input={inputFor('eating', long)} width={358} onDay={onDay} />);
    const start = translateOf('record-chart-strip');
    down(200);
    move(200, 5);
    const reached = onDay.mock.calls.length;
    act(() => { jest.advanceTimersByTime(4000); });
    expect(onDay.mock.calls.length).toBeGreaterThan(reached + 50);
    expect(translateOf('record-chart-strip')).toBeGreaterThan(start);
    up(200, 5);
    const settled = onDay.mock.calls.length;
    act(() => { jest.advanceTimersByTime(1000); });
    expect(onDay.mock.calls.length).toBe(settled);
  });

  it('a finger the page takes back before it moved sideways changes nothing', () => {
    const onSettle = jest.fn();
    render(<RecordChart input={inputFor('vomit')} width={358} onSettle={onSettle} />);
    down(100);
    act(() => { fireEvent(chart(), 'responderTerminate', touch(100, 100, 5)); });
    expect(onSettle).not.toHaveBeenCalled();
  });

  it('Reduce Motion starts no spring', () => {
    const spring = jest.spyOn(Animated, 'spring');
    const drag = () => { down(300); move(300, 200); up(300, 200); };
    render(<RecordChart input={inputFor('vomit')} width={358} />);
    drag();
    expect(spring).toHaveBeenCalled();
    screen.unmount();
    spring.mockClear();
    mockReduced = true;
    render(<RecordChart input={inputFor('vomit')} width={358} />);
    drag();
    expect(spring).not.toHaveBeenCalled();
    spring.mockRestore();
  });
});

describe('the list leads', () => {
  it('moveTo moves the marker and commits nothing until it rests, and calls no one', () => {
    const commits = jest.fn();
    const onDay = jest.fn();
    const ref = createRef<RecordChartHandle>();
    const markerX = new Animated.Value(0);
    render(
      <Profiler id="chart" onRender={commits}>
        <RecordChart ref={ref} input={inputFor('vomit')} width={358} onDay={onDay} onSettle={onDay} markerX={markerX} />
      </Profiler>,
    );
    const before = translateOf('record-chart-marker');
    commits.mockClear();
    act(() => { ref.current!.moveTo('2026-08-05'); ref.current!.moveTo('2026-08-04'); });
    expect(commits).not.toHaveBeenCalled();
    expect(translateOf('record-chart-marker')).toBeLessThan(before);
    expect(JSON.stringify(markerX)).toBe(String(translateOf('record-chart-marker')));
    act(() => { jest.advanceTimersByTime(500); });
    expect(chart().props.accessibilityValue.text).toContain('Aug 2 to 8');
    expect(onDay).not.toHaveBeenCalled();
  });

  it('is ignored while a finger is down', () => {
    const ref = createRef<RecordChartHandle>();
    render(<RecordChart ref={ref} input={inputFor('vomit')} width={358} />);
    down(300);
    const held = translateOf('record-chart-marker');
    act(() => ref.current!.moveTo('2026-08-04'));
    expect(translateOf('record-chart-marker')).toBe(held);
  });
});

describe('VoiceOver', () => {
  const swipe = (actionName: string) => act(() => { fireEvent(chart(), 'accessibilityAction', { nativeEvent: { actionName } }); });

  it('is one adjustable: a swipe is a week and speaks it', () => {
    const onSettle = jest.fn();
    render(<RecordChart input={inputFor('vomit')} width={358} onSettle={onSettle} />);
    expect(chart().props.accessibilityRole).toBe('adjustable');
    swipe('decrement');
    expect(onSettle).toHaveBeenLastCalledWith('2027-01-16', 'swipe');
    expect(chart().props.accessibilityValue.text).toMatch(/^1 vomit, .*Jan 10 to 16/);
    swipe('decrement');
    expect(chart().props.accessibilityValue.text).toContain('nothing logged');
    swipe('increment');
    swipe('increment');
    swipe('increment');
    expect(onSettle).toHaveBeenCalledTimes(4);
    expect(onSettle).toHaveBeenLastCalledWith(TODAY, 'swipe');
  });
});

it('a view switch keeps the day', () => {
  const view = render(<RecordChart input={inputFor('vomit')} width={358} initialDay="2026-08-04" />);
  const x = translateOf('record-chart-marker');
  view.rerender(<RecordChart input={inputFor('eating')} width={358} initialDay="2026-08-04" />);
  expect(translateOf('record-chart-marker')).toBeCloseTo(x);
});

it('a day the record no longer holds moves to one it does, and the page and VoiceOver are told', () => {
  const onDay = jest.fn();
  const view = render(<RecordChart input={inputFor('eating')} width={358} initialDay="2026-08-04" onDay={onDay} />);
  view.rerender(<RecordChart input={inputFor('eating', factsOf(mealDays('2027-01-10', TODAY), TODAY))} width={358} onDay={onDay} />);
  expect(onDay.mock.calls).toEqual([['2027-01-10']]);
  expect(chart().props.accessibilityValue.text).toContain('Jan 10 to 16');
});

it('the line runs under the marks, and a tick clears a gap in it', () => {
  render(<RecordChart input={inputFor('medicine')} width={358} />);
  const order = screen.root.findAll((n: { type: unknown; props: { testID?: unknown } }) => typeof n.type === 'string' && /^record-chart-(line|strip|marker)$/.test(String(n.props.testID))).map((n: { props: { testID?: unknown } }) => n.props.testID);
  expect(order).toEqual(['record-chart-line', 'record-chart-strip', 'record-chart-marker']);
  // One layer of gaps, drawn before every chapter: a gap never covers a neighbour's tick.
  const drawn = screen.root.findAll((n: { type: unknown; props: { testID?: unknown } }) => typeof n.type === 'string' && /tick-gaps|chart-doses/.test(String(n.props.testID)));
  expect(drawn[0].props.testID).toBe('record-chart-tick-gaps');
  expect(new Set(drawn.slice(1).map((n: { props: { testID?: unknown } }) => n.props.testID))).toEqual(new Set(['record-chart-doses']));
});

it('two weigh ins on one day are two values, with no key clash', () => {
  const warn = jest.spyOn(console, 'error').mockImplementation(() => {});
  const input = inputFor('weight');
  const twice = ['08', '18'].map((h, i) => ({ occurredAt: at('2026-11-14', Number(h)).toISOString(), weightKg: lbsToKg(20 - i * 9) }));
  render(<RecordChart input={{ ...input, weighIns: twice }} width={358} />);
  expect(screen.getAllByText(/lb$/, { includeHiddenElements: true })).toHaveLength(2);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});
