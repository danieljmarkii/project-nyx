// An entry's note as its row shows it (CUL-1172; History v2 spec §3.6 rule G): the owner's
// own words on one line, quoted, cut at a word, with the ellipsis INSIDE the quotes.
//
// Cut here rather than by `numberOfLines`, whose tail cut lands mid-word and takes the closing
// quote with it. The width is estimated (`lib/textWidth.ts`) at the text size on screen, so the
// line holds on a small phone, on a wide column and at a large text setting.

import { ESTIMATE_HEADROOM, estimateTextWidth } from './textWidth';

/** The note on one line: line breaks and runs of spaces become single spaces, so a word on a
 *  note's second line is never hidden behind its first. Null for no note. */
export function noteOnOneLine(note: string | null | undefined): string | null {
  const line = (note ?? '').replace(/\s+/g, ' ').trim();
  return line.length === 0 ? null : line;
}

/** `“Her left ear again”`, or `“Her left ear…”` when it does not fit `width` points at
 *  `fontSize`. The only cut inside a word is a first word wider than the whole line. */
export function quoteNote(line: string, width: number, fontSize: number): string {
  const fits = (s: string) => estimateTextWidth(s, fontSize, 0) <= width * ESTIMATE_HEADROOM;
  const whole = `“${line}”`;
  if (fits(whole)) return whole;
  const cutTo = (kept: string) => `“${kept.replace(/[\s.,;:…]+$/, '')}…”`;
  const words = line.split(' ');
  for (let n = words.length - 1; n > 0; n -= 1) {
    const cut = cutTo(words.slice(0, n).join(' '));
    if (fits(cut)) return cut;
  }
  // Whole code points, so an emoji is never halved.
  const chars = Array.from(words[0]);
  for (let n = chars.length - 1; n > 1; n -= 1) {
    const cut = cutTo(chars.slice(0, n).join(''));
    if (fits(cut)) return cut;
  }
  return cutTo(chars[0]);
}
