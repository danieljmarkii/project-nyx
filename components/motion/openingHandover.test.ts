import { Animated } from 'react-native';
import { beatsAt, beginHandover, endHandover, openingHandover, openingHouse, openingTabGrey } from './openingHandover';
import { TAB_GESTURE } from './tabMotion';

const read = (v: unknown): number => (v as { __getValue: () => number }).__getValue();

describe('the opening handover', () => {
  afterEach(endHandover);

  it('hides the app\'s pieces while a film plays and puts every one back', () => {
    beginHandover();
    expect([openingHandover.plus, openingHandover.dot, openingHandover.tabInk].map(read)).toEqual([0, 0, 0]);
    expect(read(openingTabGrey)).toBe(1);
    endHandover();
    expect([openingHandover.plus, openingHandover.dot, openingHandover.tabInk].map(read)).toEqual([1, 1, 1]);
    expect(read(openingTabGrey)).toBe(0);
    expect(read(openingHandover.house)).toBe(0);
  });

  it("plays the tab bar's own beats: each ends on its value, and both ends are rest", () => {
    for (const beats of [TAB_GESTURE.houseX, TAB_GESTURE.houseY]) {
      expect(beatsAt(beats, 0)).toBeCloseTo(1);
      beats.forEach((b) => expect(beatsAt(beats, b.at)).toBeCloseTo(b.to));
      expect(beatsAt(beats, 1)).toBe(1);
    }
  });

  it('squashes the house as the landing plays, and not before or after', () => {
    expect([read(openingHouse.houseX), read(openingHouse.houseY)]).toEqual([1, 1]);
    openingHandover.house.setValue(0.22);
    expect(read(openingHouse.houseX)).toBeCloseTo(1.06, 2);
    expect(read(openingHouse.houseY)).toBeCloseTo(0.88, 2);
    openingHandover.house.setValue(1);
    expect([read(openingHouse.houseX), read(openingHouse.houseY)]).toEqual([1, 1]);
  });

  // React Native's order (Animation.js, RCTFrameAnimation.mm): a stopped native animation
  // reports the value it stopped on once JavaScript has moved on, and that report is
  // written over the value. Staged here, since the test renderer has no native side.
  it('cut short, the stopped film\'s late report never has the last word', () => {
    type Native = Animated.Value & { __onAnimatedValueUpdateReceived: (v: number) => void };
    const pieces = Object.values(openingHandover) as Native[];
    const reports: (() => void)[] = [];
    const timing = jest.spyOn(Animated, 'timing').mockImplementation(((value: Native, { toValue }: { toValue: number }) => ({
      start: () => reports.push(() => value.__onAnimatedValueUpdateReceived(toValue)),
    })) as unknown as typeof Animated.timing);
    try {
      beginHandover();
      pieces.forEach((v) => reports.push(() => v.__onAnimatedValueUpdateReceived(0.4)));
      endHandover();
      reports.forEach((deliver) => deliver());
      expect(pieces.map(read)).toEqual([1, 1, 1, 0, 1, 1, 1]);
    } finally {
      timing.mockRestore();
    }
  });
});
