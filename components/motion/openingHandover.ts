// The opening's seam with the app (CUL-3345). While the film plays, the real +, the real
// tab dot and the Home tab's ink are held back, and each shows only as the film's own copy
// gives way to it. `FAB.tsx`, `NyxTabBar.tsx` and the welcome screen read these; the film
// alone writes them.
//
// AT REST EVERYTHING IS AS THE APP DRAWS IT: opacity 1, no squash, no grey twin. That is
// the state with no film, the state a release build never leaves, and the state
// `endHandover` restores however a film ends (played out, cut by a tap, unmounted).
//
// They are native driver values, so the swap keeps its frame while JavaScript is busy.

import { useSyncExternalStore } from 'react';
import { Animated } from 'react-native';
import { TAB_GESTURE, type Beat } from './tabMotion';

export const openingHandover = {
  /** The + disc's opacity. */
  plus: new Animated.Value(1),
  /** The tab bar's active dot's opacity. */
  dot: new Animated.Value(1),
  /** The Home tab: 0 is a tab you are not on, 1 is the one you are. */
  tabInk: new Animated.Value(1),
  /** The Home icon's squash, from the landing (0) to rest (1). Both ends are no squash. */
  house: new Animated.Value(0),
  /** The welcome screen's mark, its name, and its words and buttons (CUL-3360). */
  mark: new Animated.Value(1),
  word: new Animated.Value(1),
  way: new Animated.Value(1),
} as const;

/** The tab bar's own beats as one curve of progress, so a clock can play them. */
export function beatsAt(beats: readonly Beat[], x: number): number {
  let from = { at: 0, to: 1 };
  for (const b of beats) {
    if (x <= b.at) return from.to + (b.to - from.to) * b.easing((x - from.at) / (b.at - from.at));
    from = b;
  }
  return from.to;
}

const STEPS = Array.from({ length: 56 }, (_, i) => i / 55);
const squash = (beats: readonly Beat[]) =>
  openingHandover.house.interpolate({ inputRange: STEPS, outputRange: STEPS.map((x) => beatsAt(beats, x)) });

/** The Home glyph's scale while a film plays (`TabGestureValues`' own two keys). */
export const openingHouse = { houseX: squash(TAB_GESTURE.houseX), houseY: squash(TAB_GESTURE.houseY) };

/** The grey twin's opacity: it covers the inked tab, and leaves as the dot lands. */
export const openingTabGrey = openingHandover.tabInk.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

let playing = false;
const listeners = new Set<() => void>();
function setPlaying(next: boolean): void {
  if (playing === next) return;
  playing = next;
  listeners.forEach((l) => l());
}

export function beginHandover(): void {
  openingHandover.plus.setValue(0);
  openingHandover.dot.setValue(0);
  openingHandover.tabInk.setValue(0);
  openingHandover.house.setValue(0);
  openingHandover.mark.setValue(0);
  openingHandover.word.setValue(0);
  openingHandover.way.setValue(0);
  setPlaying(true);
}

/** One frame: the shortest animation that reports back. */
const REPORT_FRAME = 1000 / 60;

/**
 * Put every piece back. Setting the value is not enough when a film is cut short: a native
 * animation answers its own stop AFTER this runs, with the value it stopped on (0, a hidden
 * +), and React Native writes that over the JavaScript value and re-renders the view with
 * it. So each piece then runs one frame to the value it already has: that animation's
 * report is queued behind the stopped one's, and the last word is always rest.
 */
export function endHandover(): void {
  if (!playing) return;
  const rest = (value: Animated.Value, toValue: number) => {
    value.setValue(toValue);
    Animated.timing(value, { toValue, duration: REPORT_FRAME, useNativeDriver: true }).start();
  };
  rest(openingHandover.plus, 1);
  rest(openingHandover.dot, 1);
  rest(openingHandover.tabInk, 1);
  rest(openingHandover.house, 0);
  rest(openingHandover.mark, 1);
  rest(openingHandover.word, 1);
  rest(openingHandover.way, 1);
  setPlaying(false);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const isPlaying = () => playing;

/** True while a film is up: the only time the tab bar draws its grey twin. */
export function useOpeningPlaying(): boolean {
  return useSyncExternalStore(subscribe, isPlaying, isPlaying);
}
