import { ESTIMATE_HEADROOM, estimateTextWidth } from './textWidth';
import { noteOnOneLine, quoteNote } from './noteQuote';

const NOTE = 'Her left ear again, scratching at it after dinner and shaking her head';

describe('noteOnOneLine', () => {
  it('reads line breaks and runs of spaces as one space, so a second line is never hidden', () => {
    expect(noteOnOneLine('  Vomited\n\nblood in it\t twice ')).toBe('Vomited blood in it twice');
  });
  it('is null for no note and for a blank one', () => {
    for (const none of [null, undefined, '', ' \n\t ']) expect(noteOnOneLine(none)).toBeNull();
  });
});

describe('quoteNote — one line, cut at a word, the ellipsis inside the quotes (rule G)', () => {
  it('quotes a note that fits, whole and unchanged', () => {
    expect(quoteNote('Paws again.', 230, 12)).toBe('“Paws again.”');
  });

  it('at every width and text size: whole words, inside the width, and the longest that fits', () => {
    const words = NOTE.split(' ');
    for (const width of [120, 180, 230, 300]) {
      for (const size of [12, 18, 24]) {
        const drawn = quoteNote(NOTE, width, size);
        const m = /^“(.*)…”$/.exec(drawn);
        expect(m).not.toBeNull();
        const n = m![1].split(' ').length;
        expect(m![1]).toBe(words.slice(0, n).join(' ').replace(/,$/, ''));
        expect(estimateTextWidth(drawn, size, 0)).toBeLessThanOrEqual(width * ESTIMATE_HEADROOM);
        const oneMore = `“${words.slice(0, n + 1).join(' ')}…”`;
        expect(estimateTextWidth(oneMore, size, 0)).toBeGreaterThan(width * ESTIMATE_HEADROOM);
      }
    }
  });

  it('draws the whole note once the line is wide enough', () => {
    expect(quoteNote(NOTE, 900, 12)).toBe(`“${NOTE}”`);
  });

  it('cuts a first word wider than the line where it stands, never through an emoji', () => {
    expect(quoteNote('Scraaaaaaaaaaaaaaaaaaaaaatching', 80, 12)).toMatch(/^“Scra+…”$/);
    expect(quoteNote('🐾'.repeat(30), 80, 12)).toMatch(/^“(🐾)+…”$/u);
  });
});
