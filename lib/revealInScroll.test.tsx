import { isWhollyInView, scrollDeltaToReveal } from './revealInScroll';

const FRAME = { top: 100, bottom: 580 };

describe('scrollDeltaToReveal (CUL-2088)', () => {
  it('a node wholly in view needs no scroll', () => {
    expect(scrollDeltaToReveal({ top: 200, bottom: 300 }, FRAME, 16)).toBe(0);
    expect(isWhollyInView({ top: 200, bottom: 300 }, FRAME)).toBe(true);
  });

  it('a node below the fold (the photo meal on a small phone) scrolls up until its bottom is in, with the margin', () => {
    expect(scrollDeltaToReveal({ top: 560, bottom: 660 }, FRAME, 16)).toBe(96);
    expect(isWhollyInView({ top: 560, bottom: 660 }, FRAME)).toBe(false);
  });

  it('a node taller than the frame shows its start, never scrolls past it', () => {
    expect(scrollDeltaToReveal({ top: 300, bottom: 1000 }, FRAME, 16)).toBe(184);
  });

  it('a node above the frame scrolls down to it', () => {
    expect(scrollDeltaToReveal({ top: 40, bottom: 140 }, FRAME, 16)).toBe(-76);
  });
});

// CUL-3243: the Snackbar's band, as an inset from the frame's foot. The Snackbar is rendered for
// the mirror pin; the tab bar it imports reaches the client, stubbed here.
jest.mock('./supabase', () => ({ supabase: {} }));
import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Snackbar } from '../components/ui/Snackbar';
import { useSnackbarStore } from '../store/snackbarStore';
import { theme } from '../constants/theme';
import {
  frameAbove,
  revealFrameFor,
  SNACKBAR_BERTH_OVER_TAB,
  SNACKBAR_CARD_PAD_Y,
  SNACKBAR_MESSAGE_LINES,
  snackbarBandInset,
} from './revealInScroll';

const TAB = 83;

describe('snackbarBandInset (CUL-3243)', () => {
  it('on a phone: the berth over the tab bar plus the tallest card the message can make', () => {
    const card = SNACKBAR_MESSAGE_LINES * theme.lineHeightBody + SNACKBAR_CARD_PAD_Y * 2;
    expect(snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: 1 })).toBe(TAB + SNACKBAR_BERTH_OVER_TAB + card);
    // A side-only seat (a held column) keeps the berth.
    expect(snackbarBandInset({ seat: { left: 40, right: 40 }, tabHeight: TAB, fontScale: 1 }))
      .toBe(TAB + SNACKBAR_BERTH_OVER_TAB + card);
  });

  it('on a rail: the seat’s own bottom replaces the berth', () => {
    const card = SNACKBAR_MESSAGE_LINES * theme.lineHeightBody + SNACKBAR_CARD_PAD_Y * 2;
    expect(snackbarBandInset({ seat: { bottom: 50 }, tabHeight: TAB, fontScale: 1 })).toBe(50 + card);
  });

  it('larger text makes a taller band; a scale below one never shrinks it', () => {
    const at1 = snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: 1 });
    expect(snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: 2 })).toBe(at1 + SNACKBAR_MESSAGE_LINES * theme.lineHeightBody);
    expect(snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: 0.8 })).toBe(at1);
    expect(snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: Number.NaN })).toBe(at1);
  });

  it('the door at the very foot of a short phone: the reveal lifts the card, and the call line above it, clear of the band', () => {
    const windowH = 667;
    const frame = { top: 100, bottom: windowH };
    const inset = snackbarBandInset({ seat: null, tabHeight: TAB, fontScale: 1 });
    const bandTop = windowH - inset;
    const card = { top: windowH - 44 - 72, bottom: windowH - 44 };
    const callLine = { top: card.top - 60, bottom: card.top - 20 };
    expect(card.bottom).toBeGreaterThan(bandTop);
    const dy = scrollDeltaToReveal(card, frameAbove(frame, inset), 16);
    expect(card.bottom - dy).toBeLessThanOrEqual(bandTop - 16);
    expect(callLine.bottom - dy).toBeLessThanOrEqual(bandTop);
    expect(callLine.top - dy).toBeGreaterThanOrEqual(frame.top);
  });

  it('frameAbove raises the foot and never past the top', () => {
    expect(frameAbove({ top: 100, bottom: 600 }, 200)).toEqual({ top: 100, bottom: 400 });
    expect(frameAbove({ top: 100, bottom: 600 }, 900)).toEqual({ top: 100, bottom: 100 });
    expect(frameAbove({ top: 100, bottom: 600 }, -5)).toEqual({ top: 100, bottom: 600 });
  });
});

describe('the mirrors answer the Snackbar’s own question (C-34)', () => {
  it('its berth, its card’s padding and its two-line message, read off the rendered Snackbar', () => {
    useSnackbarStore.setState({ visible: true, payload: { message: 'Link copied.' } });
    const v = render(<Snackbar />);
    const text = v.getByText('Link copied.');
    expect(text.props.numberOfLines).toBe(SNACKBAR_MESSAGE_LINES);
    // Walk up: the card (the message's parent View), then the wrapper.
    let node = text.parent;
    let card: Record<string, unknown> | null = null;
    let wrapper: Record<string, unknown> | null = null;
    while (node) {
      const flat = StyleSheet.flatten(node.props.style) as Record<string, unknown> | undefined;
      if (!card && flat?.paddingVertical !== undefined) card = flat;
      if (flat?.position === 'absolute') { wrapper = flat; break; }
      node = node.parent;
    }
    expect(card?.paddingVertical).toBe(SNACKBAR_CARD_PAD_Y);
    // TAB_HEIGHT + the berth, whatever the tab bar's height is today.
    const { TAB_HEIGHT } = jest.requireActual('../components/nav/NyxTabBar');
    expect(wrapper?.bottom).toBe(TAB_HEIGHT + SNACKBAR_BERTH_OVER_TAB);
    // The message names no line height of its own: the band's body leading is a ceiling over
    // the face's natural one. If it gains one, the mirror must take it.
    const msg = StyleSheet.flatten(text.props.style) as Record<string, unknown>;
    expect(msg.lineHeight === undefined || (msg.lineHeight as number) <= theme.lineHeightBody).toBe(true);
  });
});

describe('revealFrameFor (CUL-3271)', () => {
  const frame = { top: 100, bottom: 600 };
  // 200 inset leaves 300 above the band; a node needs its height plus the margin there.
  it('a node that fits above the band with its margin is judged clear of it', () => {
    expect(revealFrameFor({ top: 0, bottom: 284 }, frame, 200, 16)).toEqual({ frame: { top: 100, bottom: 400 }, clearOfBand: true });
  });
  it('one point taller falls back to the whole frame and says it is not clear of the band', () => {
    expect(revealFrameFor({ top: 0, bottom: 285 }, frame, 200, 16)).toEqual({ frame, clearOfBand: false });
  });
});
