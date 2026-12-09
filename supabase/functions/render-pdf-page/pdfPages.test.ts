// The fixture tests for the page renderer (CUL-3028). Done when: "fixtures 1, 2, 6, 11
// and 12 from the brief render or refuse as stated" (docs/research/
// 2026-12-visit-summary-pdf-support.md §8). Fixture 10's form value and sticky note pin
// the PM's flags ruling: forms and annotations on, and what a picture cannot show is
// counted, not dropped in silence. Every file is synthetic; fixtures/make_fixtures.py
// writes them.

import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  inspectPdf,
  MAX_PDF_BYTES,
  MAX_PIECES_PER_PAGE,
  MAX_PX_PER_PT,
  pieceGrid,
  SMALL_GLYPHS_TO_FLAG,
  SMALL_PRINT_PX_PER_PT,
  type PdfPageRgba,
  renderPdfPage,
  renderPdfPageRgba,
} from './pdfPages.ts';

const fixture = (name: string): Promise<Uint8Array> => Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url));

// A letter page is 612 x 792 pt; its long edge scaled to 1,568 px makes it 1,212 wide (1,211.6 rounded).
const LETTER_1568 = { width: 1212, height: 1568 };
const LETTER_2576 = { width: 1991, height: 2576 };

/** Pixels darker than mid grey inside a box, in pixel coordinates. */
function inkIn(page: Extract<PdfPageRgba, { ok: true }>, x0: number, y0: number, x1: number, y1: number): number {
  let dark = 0;
  for (let y = Math.max(0, y0); y < Math.min(page.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(page.width, x1); x++) {
      const i = (y * page.width + x) * 4;
      const luma = 0.299 * page.rgba[i] + 0.587 * page.rgba[i + 1] + 0.114 * page.rgba[i + 2];
      if (luma < 128) dark++;
    }
  }
  return dark;
}

function rendered(page: PdfPageRgba): Extract<PdfPageRgba, { ok: true }> {
  if (!page.ok) throw new Error(`expected a page, got the refusal ${page.refusal}`);
  return page;
}

function isJpeg(bytes: Uint8Array): boolean {
  const n = bytes.length;
  return n > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[n - 2] === 0xff && bytes[n - 1] === 0xd9;
}

// ── 1 · a digital lab result, 2 pages, small print ──────────────────────────────────

Deno.test('fixture 1: a 2 page digital lab result counts 2 pages and renders both as JPEGs', async () => {
  const bytes = await fixture('f01-lab-2p.pdf');
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0, pages: [{ pageNumber: 1, pieces: 1, smallPrint: false, split: false }, { pageNumber: 2, pieces: 1, smallPrint: false, split: false }] });
  for (const pageNumber of [1, 2]) {
    const pic = await renderPdfPage(bytes, pageNumber);
    assert(pic.ok);
    assertEquals([pic.pageNumber, pic.pageCount, pic.width, pic.height], [pageNumber, 2, LETTER_1568.width, LETTER_1568.height]);
    assert(isJpeg(pic.jpeg), 'a whole JPEG, start and end markers');
    assertEquals(pic.unseen, { comments: 0, attachments: 0, filledFields: 0 });
  }
});

Deno.test('fixture 1: the 7 pt results table reaches the picture, at both long edges', async () => {
  const bytes = await fixture('f01-lab-2p.pdf');
  const small = rendered(await renderPdfPageRgba(bytes, 1, 1568));
  assertEquals({ width: small.width, height: small.height }, LETTER_1568);
  // The table runs from y = 700 pt down 48 rows of 13 pt; x from 54 pt.
  const s = 1568 / 792;
  const table = inkIn(small, Math.round(54 * s), Math.round((792 - 705) * s), Math.round(450 * s), Math.round((792 - 80) * s));
  assert(table > 5000, `the table drew ${table} dark pixels`);
  // The page's foot, below the last row, stays white: the ink is the table, not noise.
  assertEquals(inkIn(small, 0, Math.round((792 - 60) * s), small.width, small.height), 0);

  const large = rendered(await renderPdfPageRgba(bytes, 2, 2576));
  assertEquals({ width: large.width, height: large.height }, LETTER_2576);
  assert(inkIn(large, 0, 0, large.width, large.height) > table, 'more pixels at the larger edge');
});

// ── 2 · the same lab result as a scan, no text layer ────────────────────────────────

Deno.test('fixture 2: the scanned lab result renders both pages with the table in them', async () => {
  const bytes = await fixture('f02-scan-2p.pdf');
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0, pages: [{ pageNumber: 1, pieces: 1, smallPrint: false, split: false }, { pageNumber: 2, pieces: 1, smallPrint: false, split: false }] });
  for (const pageNumber of [1, 2]) {
    const page = rendered(await renderPdfPageRgba(bytes, pageNumber));
    // A 150 dpi scan of a letter page is 612 x 792.48 pt, so it scales to 1,211 wide, not 1,212.
    assertEquals({ width: page.width, height: page.height }, { width: 1211, height: 1568 });
    const s = 1568 / 792;
    const table = inkIn(page, Math.round(54 * s), Math.round((792 - 705) * s), Math.round(450 * s), Math.round((792 - 80) * s));
    assert(table > 5000, `page ${pageNumber} of the scan drew ${table} dark pixels`);
    const pic = await renderPdfPage(bytes, pageNumber);
    assert(pic.ok && isJpeg(pic.jpeg));
  }
});

// ── 6 · password protected ──────────────────────────────────────────────────────────

Deno.test('fixture 6: a file that needs a password to open is refused as locked, AES and RC4', async () => {
  for (const name of ['f06-locked-aes.pdf', 'f06-locked-rc4.pdf']) {
    const bytes = await fixture(name);
    assertEquals(await inspectPdf(bytes), { ok: false, refusal: 'locked' }, name);
    assertEquals(await renderPdfPage(bytes, 1), { ok: false, refusal: 'locked' }, name);
  }
});

Deno.test('fixture 6, its neighbour: an owner password alone opens in any viewer, so it is read', async () => {
  const bytes = await fixture('f06-owner-only.pdf');
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0, pages: [{ pageNumber: 1, pieces: 1, smallPrint: false, split: false }, { pageNumber: 2, pieces: 1, smallPrint: false, split: false }] });
  const pic = await renderPdfPage(bytes, 1);
  assert(pic.ok && isJpeg(pic.jpeg));
});

// ── 11 · corrupt, and zero pages ────────────────────────────────────────────────────

Deno.test('fixture 11: a cut off file and a %PDF- header over noise are refused as broken', async () => {
  for (const name of ['f11-truncated.pdf', 'f11-garbage.pdf']) {
    const bytes = await fixture(name);
    assertEquals(await inspectPdf(bytes), { ok: false, refusal: 'broken' }, name);
    assertEquals(await renderPdfPage(bytes, 1), { ok: false, refusal: 'broken' }, name);
  }
});

Deno.test('fixture 11: a well formed file with no pages is refused as empty', async () => {
  const bytes = await fixture('f11-zero-pages.pdf');
  assertEquals(await inspectPdf(bytes), { ok: false, refusal: 'empty' });
  assertEquals(await renderPdfPage(bytes, 1), { ok: false, refusal: 'empty' });
});

// ── 12 · a rotated page and a landscape page ────────────────────────────────────────

Deno.test('fixture 12: a portrait page carrying /Rotate 90 comes out landscape, as a viewer shows it', async () => {
  const bytes = await fixture('f12-rotated.pdf');
  const page = rendered(await renderPdfPageRgba(bytes, 1));
  assertEquals({ width: page.width, height: page.height }, { width: 1568, height: 1212 });
  // Turned a quarter clockwise, the page's text starts at the top right, so the left
  // edge stays white and the top right corner carries ink.
  assertEquals(inkIn(page, 0, 0, 100, page.height), 0);
  assert(inkIn(page, page.width - 200, 0, page.width, 600) > 0);
});

Deno.test('fixture 12: a landscape page renders landscape at both long edges', async () => {
  const bytes = await fixture('f12-landscape.pdf');
  const small = rendered(await renderPdfPageRgba(bytes, 1, 1568));
  assertEquals({ width: small.width, height: small.height }, { width: 1568, height: 1212 });
  const large = rendered(await renderPdfPageRgba(bytes, 1, 2576));
  assertEquals({ width: large.width, height: large.height }, { width: 2576, height: 1991 });
  assert(inkIn(small, 0, 0, small.width, 300) > 0, 'the heading is drawn');
});

// ── 10, the parts the ruling pins: forms on, and what a picture cannot show ──────────

Deno.test('forms on: a filled field with no appearance stream still draws its value', async () => {
  // The spike's R5: missing on Android 14 and older and with forms off, drawn with them on.
  const page = rendered(await renderPdfPageRgba(await fixture('f10-form-value.pdf'), 1));
  const s = 1568 / 792;
  // The field's box is x 54 to 354 pt, y 640 to 680 pt, with no border.
  const value = inkIn(page, Math.round(54 * s), Math.round((792 - 680) * s), Math.round(354 * s), Math.round((792 - 640) * s));
  assert(value > 500, `the field drew ${value} dark pixels; forms are off if this is 0`);
  // A long entry would be clipped to the box, so a filled text field is counted too.
  assertEquals(page.unseen, { comments: 0, attachments: 0, filledFields: 1 });
});

Deno.test('annotations on: a FreeText note is drawn', async () => {
  // The spike's R8: nothing without FPDF_ANNOT, drawn with it.
  const page = rendered(await renderPdfPageRgba(await fixture('f10-freetext-note.pdf'), 1));
  const s = 1568 / 792;
  // The note's box is x 54 to 354 pt, y 600 to 660 pt.
  const note = inkIn(page, Math.round(54 * s), Math.round((792 - 660) * s), Math.round(354 * s), Math.round((792 - 600) * s));
  assert(note > 500, `the note drew ${note} dark pixels; annotations are off if this is 0`);
});

Deno.test('a sticky note is counted as unseen, because its words never reach a picture', async () => {
  const pic = await renderPdfPage(await fixture('f10-sticky-note.pdf'), 1);
  assert(pic.ok);
  assertEquals(pic.unseen, { comments: 1, attachments: 0, filledFields: 0 });
});

// ── the byte checks ─────────────────────────────────────────────────────────────────

Deno.test('a JPEG stored as a PDF is refused as not_pdf before PDFium reads it', async () => {
  const bytes = await fixture('not-a-pdf.jpg.pdf');
  assertEquals(await inspectPdf(bytes), { ok: false, refusal: 'not_pdf' });
  assertEquals(await inspectPdf(new Uint8Array()), { ok: false, refusal: 'not_pdf' });
});

Deno.test('15 MiB is read; one byte over is refused as too_large, measured on the bytes', async () => {
  const lab = await fixture('f01-lab-2p.pdf');
  const atLimit = new Uint8Array(MAX_PDF_BYTES);
  atLimit.set(lab); // a whole PDF, then zero padding, which readers ignore after %%EOF
  assertEquals(await inspectPdf(atLimit), { ok: true, pageCount: 2, embeddedFiles: 0, pages: [{ pageNumber: 1, pieces: 1, smallPrint: false, split: false }, { pageNumber: 2, pieces: 1, smallPrint: false, split: false }] });
  const over = new Uint8Array(MAX_PDF_BYTES + 1);
  over.set(lab);
  assertEquals(await inspectPdf(over), { ok: false, refusal: 'too_large' });
});

// ── the caller's mistakes throw, rather than read as a refusal ──────────────────────

Deno.test('a page past the end, page 0, or an unpriced long edge is a caller bug and throws', async () => {
  const bytes = await fixture('f01-lab-2p.pdf');
  await assertRejects(() => renderPdfPage(bytes, 3), RangeError, 'page 3 of a 2 page file');
  await assertRejects(() => renderPdfPage(bytes, 0), RangeError);
  // @ts-expect-error: 2000 is not a LongEdge; the runtime check is for an untyped caller.
  await assertRejects(() => renderPdfPage(bytes, 1, 2000), RangeError);
});

Deno.test('the engine survives a refusal: a good file still renders after a broken one', async () => {
  assertEquals(await inspectPdf(await fixture('f11-garbage.pdf')), { ok: false, refusal: 'broken' });
  const pic = await renderPdfPage(await fixture('f01-lab-2p.pdf'), 2);
  assert(pic.ok && isJpeg(pic.jpeg));
});

// ── the adversarial pass's breaks (CUL-3028), each pinned loud ──────────────────────

async function unseenOf(name: string) {
  const page = rendered(await renderPdfPageRgba(await fixture(name), 1));
  return page.unseen;
}

Deno.test('words held only as rich text (/RC) count, on a sticky note and on other markup', async () => {
  assertEquals(await unseenOf('adv-note-rich-text-only.pdf'), { comments: 2, attachments: 0, filledFields: 0 });
});

Deno.test('a popup holding the words its parent lacks counts once; a note and its popup count once', async () => {
  assertEquals(await unseenOf('adv-popup-holds-words.pdf'), { comments: 1, attachments: 0, filledFields: 0 });
  assertEquals(await unseenOf('adv-note-with-popup.pdf'), { comments: 1, attachments: 0, filledFields: 0 });
});

Deno.test('a FreeText note with no appearance of its own counts, since it may draw as an empty box', async () => {
  assertEquals(await unseenOf('adv-freetext-rich-no-appearance.pdf'), { comments: 1, attachments: 0, filledFields: 0 });
});

Deno.test('an annotation PDFium cannot draw without an appearance counts: a named stamp, a line', async () => {
  assertEquals(await unseenOf('adv-stamp-line-no-appearance.pdf'), { comments: 2, attachments: 0, filledFields: 0 });
});

Deno.test('a comment on a shape counts; a drawn highlight with no comment does not', async () => {
  assertEquals(await unseenOf('adv-square-comment.pdf'), { comments: 1, attachments: 0, filledFields: 0 });
});

Deno.test('a file attachment annotation and an embedded file are both counted', async () => {
  const bytes = await fixture('adv-attachments.pdf');
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 1, embeddedFiles: 1, pages: [{ pageNumber: 1, pieces: 1, smallPrint: false, split: false }] });
  assertEquals(await unseenOf('adv-attachments.pdf'), { comments: 0, attachments: 1, filledFields: 0 });
});

Deno.test('a dynamic XFA form is refused, not read as its "please wait" page', async () => {
  const bytes = await fixture('adv-xfa-dynamic.pdf');
  assertEquals(await inspectPdf(bytes), { ok: false, refusal: 'xfa_form' });
  assertEquals(await renderPdfPage(bytes, 1), { ok: false, refusal: 'xfa_form' });
});

Deno.test('a page whose type the long edge shrinks past reading is flagged smallPrint; a letter page is not', async () => {
  const wide = rendered(await renderPdfPageRgba(await fixture('adv-wide-page.pdf'), 1));
  assert(wide.scale.smallPrint, `a 2,400 pt page at ${wide.scale.pxPerPt} px per pt`);
  assert(wide.scale.pxPerPt < SMALL_PRINT_PX_PER_PT);
  const letter = rendered(await renderPdfPageRgba(await fixture('f01-lab-2p.pdf'), 1));
  assertEquals(letter.scale.smallPrint, false);
  // The same wide page at the larger edge is still under the floor: the flag follows the
  // page's shape, not only the edge chosen.
  const wideLarge = rendered(await renderPdfPageRgba(await fixture('adv-wide-page.pdf'), 1, 2576));
  assert(wideLarge.scale.smallPrint);
});

// ── the second adversarial pass's breaks (CUL-3028), each pinned loud ────────────────

Deno.test('a FreeText note whose appearance draws nothing still counts', async () => {
  assertEquals(await unseenOf('adv2-freetext-empty-appearance.pdf'), { comments: 1, attachments: 0, filledFields: 0 });
});

Deno.test('a popup with words different from its counted parent counts as well', async () => {
  assertEquals(await unseenOf('adv2-popup-different-words.pdf'), { comments: 2, attachments: 0, filledFields: 0 });
});

Deno.test('an XFA form is refused whether /NeedsRendering is indirect or absent', async () => {
  for (const name of ['adv2-xfa-indirect-needsrendering.pdf', 'adv2-xfa-static.pdf']) {
    assertEquals(await inspectPdf(await fixture(name)), { ok: false, refusal: 'xfa_form' }, name);
  }
});

Deno.test('type shrunk to fit on a letter page is flagged smallPrint by its glyphs; the 7 pt lab is not', async () => {
  const shrunk = rendered(await renderPdfPageRgba(await fixture('adv2-shrunk-to-fit.pdf'), 1));
  assert(shrunk.scale.pxPerPt >= SMALL_PRINT_PX_PER_PT, 'the page size alone would pass');
  assert(shrunk.scale.smallGlyphs >= SMALL_GLYPHS_TO_FLAG, `${shrunk.scale.smallGlyphs} small glyphs`);
  assert(shrunk.scale.smallPrint);
  const lab = rendered(await renderPdfPageRgba(await fixture('f01-lab-2p.pdf'), 1));
  assertEquals([lab.scale.smallGlyphs, lab.scale.smallPrint], [0, false]);
});

Deno.test('a media annotation counts as an attachment: its poster is drawn, its media is not', async () => {
  assertEquals(await unseenOf('adv2-screen-media.pdf'), { comments: 0, attachments: 1, filledFields: 0 });
});

// ── a page too small to read is read in pieces (CUL-3046, ruling a) ─────────────────

Deno.test('a small print page is cut into pieces at the floor or closer, each within the long edge', async () => {
  // Values across the whole 2,400 pt width, so every piece must carry some of them.
  const bytes = await fixture('adv3-wide-across.pdf');
  const first = rendered(await renderPdfPageRgba(bytes, 1));
  const { count } = first.piece;
  assert(count > 1, `the 2,400 pt page is read in ${count} pieces`);
  assertEquals(first.scale.pieces, count);
  for (let k = 1; k <= count; k++) {
    const p = rendered(await renderPdfPageRgba(bytes, 1, 1568, k));
    assertEquals([p.piece.index, p.piece.count], [k, count]);
    assert(p.width <= 1568 && p.height <= 1568, `piece ${k} is ${p.width} x ${p.height}`);
    assert(p.piece.pxPerPt >= SMALL_PRINT_PX_PER_PT, `piece ${k} at ${p.piece.pxPerPt} px per pt`);
    assertEquals(p.piece.smallPrint, false, 'read close enough, nothing left to flag');
    // The whole page's verdict still travels, so a caller can say the page was cut.
    assert(p.scale.smallPrint);
    const own = inkIn(p, 0, 0, p.width, p.height);
    assert(own > 1000, `piece ${k} drew ${own} dark pixels: a piece of the page, not a blank window`);
    // A different window each time, never the first piece again.
    if (k > 1) assert(p.rgba.some((v, i) => v !== first.rgba[i]), `piece ${k} repeats piece 1`);
  }
  await assertRejects(() => renderPdfPageRgba(bytes, 1, 1568, count + 1), RangeError);
});

Deno.test('type shrunk to fit is read in pieces at a scale where it reaches the floor', async () => {
  const bytes = await fixture('adv2-shrunk-to-fit.pdf');
  const p = rendered(await renderPdfPageRgba(bytes, 1));
  assert(p.piece.count > 1, `${p.piece.count} pieces`);
  assert(p.piece.smallGlyphs < SMALL_GLYPHS_TO_FLAG, `${p.piece.smallGlyphs} characters still small`);
  assertEquals(p.piece.smallPrint, false);
  const found = await inspectPdf(bytes);
  assert(found.ok);
  assertEquals(found.pages.map(({ split: _s, ...rest }) => rest), [{ pageNumber: 1, pieces: p.piece.count, smallPrint: false }]);
});

Deno.test('a page that is not small print stays one piece, the whole page, as before', async () => {
  const p = rendered(await renderPdfPageRgba(await fixture('f01-lab-2p.pdf'), 1));
  assertEquals([p.piece.index, p.piece.count, p.width, p.height], [1, 1, LETTER_1568.width, LETTER_1568.height]);
  assertEquals(p.piece.pxPerPt, p.scale.pxPerPt);
});

Deno.test('the grid: pieces overlap and cover the page; a tiny mark never cuts a page into dozens', () => {
  // A 612 x 6,000 pt strip at the floor: 918 x 9,000 px, one column.
  const strip = pieceGrid(612, 6000, [], 1568);
  assertEquals(strip.cols, 1);
  assert(strip.rows >= 6);
  assertEquals(strip.ys[0], 0);
  assertEquals(strip.ys[strip.rows - 1] + strip.height, strip.fullHeight, 'the last piece reaches the foot');
  for (let i = 1; i < strip.rows; i++) assert(strip.ys[i] < strip.ys[i - 1] + strip.height, 'neighbours overlap');
  // Ten 0.2 pt marks on a letter page ask for 52 px per pt; the cap holds it to MAX_PX_PER_PT.
  const marks = pieceGrid(612, 792, Array(10).fill(0.2), 1568);
  assertEquals(marks.pxPerPt, MAX_PX_PER_PT);
  assert(marks.cols * marks.rows <= MAX_PIECES_PER_PAGE);
  // The largest page PDF allows, flagged: the scale steps down until it fits the budget.
  const huge = pieceGrid(14400, 14400, [], 1568);
  assert(huge.cols * huge.rows <= MAX_PIECES_PER_PAGE, `${huge.cols * huge.rows} pieces`);
});

Deno.test('5 pt type on a letter page is small print: the glyph floor is type size, not PDFium\'s taller loose box', async () => {
  // Drawn at its long edge, 5 pt is 9.9 px of type, under the 10.5 px floor. PDFium's box for it
  // measures 5.85 pt, which once read as 11.6 px and left the page whole (adversarial pass 1).
  const bytes = await fixture('adv3-letter-5pt.pdf');
  const p = rendered(await renderPdfPageRgba(bytes, 1));
  assert(p.scale.smallPrint, `${p.scale.smallGlyphs} small characters at ${p.scale.pxPerPt} px per pt`);
  assert(p.piece.count > 1);
  assert(p.piece.pxPerPt * 5 >= 10.5, `5 pt type is drawn at ${p.piece.pxPerPt * 5} px in its pieces`);
  assertEquals(p.piece.smallPrint, false);
});

Deno.test('a page cut into side by side pieces says so: a line across them is whole in neither', async () => {
  const wide = await inspectPdf(await fixture('adv3-wide-across.pdf'));
  assert(wide.ok);
  assertEquals(wide.pages[0].split, true);
  const tall = pieceGrid(612, 6000, [], 1568);
  assertEquals(tall.cols, 1, 'a long strip is cut top to bottom only, so it is not split');
});

Deno.test('5 pt type in a monospaced font whose box runs tall is small print too (adversarial pass 2)', async () => {
  const p = rendered(await renderPdfPageRgba(await fixture('adv3-mono-5pt.pdf'), 1));
  assert(p.scale.smallPrint, `${p.scale.smallGlyphs} small characters`);
  assert(p.piece.count > 1, 'read in pieces');
});

Deno.test('fewer than ten small characters do not cut the page up, but are named as small print left', async () => {
  const found = await inspectPdf(await fixture('adv3-few-small.pdf'));
  assert(found.ok);
  assertEquals(found.pages, [{ pageNumber: 1, pieces: 1, smallPrint: true, split: false }]);
  const lab = await inspectPdf(await fixture('f01-lab-2p.pdf'));
  assert(lab.ok);
  assertEquals(lab.pages.map((p) => p.smallPrint), [false, false], 'a 7 pt lab is not small print');
});

