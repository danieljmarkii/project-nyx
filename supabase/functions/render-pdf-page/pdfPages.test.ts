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
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0 });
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
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0 });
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
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 2, embeddedFiles: 0 });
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
  assertEquals(await inspectPdf(atLimit), { ok: true, pageCount: 2, embeddedFiles: 0 });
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
  assertEquals(await inspectPdf(bytes), { ok: true, pageCount: 1, embeddedFiles: 1 });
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
