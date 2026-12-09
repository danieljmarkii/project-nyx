// Turn one page of a PDF into a picture (Visit summary PR-08a, CUL-3028).
//
// WHY PICTURES. Ruling O1 (PM, 2026-12-06): a PDF reaches the model as pictures of its
// pages, never as the file, so the model reads the same pixels the owner sees. Hidden
// text (white, invisible, off the page, a switched off layer) never reaches a picture
// on any engine the spike measured (docs/research/2026-12-visit-summary-pdf-spike.md §5).
//
// WHY THIS ENGINE AND THESE FLAGS. The PM's renderer ruling (2026-12-08, on CUL-3028):
// PDFium (permissive licence), one page per request, a WASM JPEG encoder, forms and
// annotations on. The flags are pinned HERE, not left to the wrapper, because what a
// picture shows depends on them (spike §5.2): without FPDF_ANNOT a FreeText note and a
// highlight vanish; without the form pass a filled-in value vanishes. A picture that
// silently drops a value the owner can see in another viewer is the quiet failure.
//
// WHAT A PICTURE NEVER SHOWS, recorded so a caller can say so rather than stay silent:
// the body of a sticky note, the comment on a highlight or other markup, a link's
// target, an embedded file, the document's metadata, and any text that lives only in
// the text layer. renderPdfPage counts the first two kinds per page, and inspectPdf
// counts embedded files, so the summary can name what it did not read. A page whose type
// is too small to read, by its size or by its glyphs, is flagged (`scale.smallPrint`),
// and an XFA form, which this build may only draw as a "please wait" page, is refused.
// A small print page is read in pieces, drawn closer (CUL-3046, ruling a; pieceGrid).
// Every doubtful case errs loud: an extra flag costs a line, a missing one costs a note.
//
// ONE PAGE PER CALL. The Edge Function CPU limit is 2 s. Measured in this session
// (Deno, a 2.1 GHz Xeon): render 10 to 55 ms a page at 1,568 px, mozjpeg 190 ms colour
// at 1,568 px and 450 ms at 2,576 px, engine start 60 ms. A whole 10 page file in one
// request does not fit at 2,576 px (spike §2.3); one page per request does, with room.
//
// This module is the seam. It reads no table, no bucket and no secret: bytes in,
// a picture or a refusal out. The HTTP entry and its deploy path come with the row
// that first calls it (PR-08b).

// @ts-types="./vendor/pdfium.esm.d.ts"
import { PDFiumModule, type PdfiumModule } from './vendor/pdfium.esm.js';
// @ts-types="./vendor/mozjpeg_enc.d.ts"
import mozjpegFactory, { type MozJpegEncodeOptions, type MozJpegModule } from './vendor/mozjpeg_enc.js';

/** The bucket's own limit (migration 044), measured here on the bytes, never the stored size. */
export const MAX_PDF_BYTES = 15 * 1024 * 1024;

/** The two long edges the spec prices: 2,576 px for a 4.7-or-later model, 1,568 px otherwise. */
export const LONG_EDGES = [1568, 2576] as const;
export type LongEdge = (typeof LONG_EDGES)[number];

/**
 * Why a file is not read. Each is refused before anything is sent, and never charged.
 *  not_pdf    the bytes are not a PDF, whatever the stored type says
 *  too_large  over MAX_PDF_BYTES
 *  locked     a password is needed to open it, or its security scheme is unsupported
 *  broken     PDFium cannot parse it, or a page in it cannot be loaded
 *  empty      it parses and has no pages
 *  xfa_form   an XFA form: a dynamic one exists only as a script this build cannot run,
 *             so PDFium draws a "please wait" page instead of the document
 */
export type PdfRefusal = 'not_pdf' | 'too_large' | 'locked' | 'broken' | 'empty' | 'xfa_form';

export type PdfInspection =
  | {
    ok: true;
    pageCount: number;
    embeddedFiles: number;
    /**
     * The first PAGES_READ pages: how many pieces each is read in, at the long edge asked;
     * small print left at the closest scale; and `split`, a page cut into side by side
     * pieces, where a line of type can be cut across two pieces and whole in neither.
     */
    pages: { pageNumber: number; pieces: number; smallPrint: boolean; split: boolean }[];
  }
  | { ok: false; refusal: PdfRefusal };

/**
 * What sits on a page that its picture cannot show. Counted on the loud side: a doubtful
 * annotation counts, because an extra "this page has a note we could not read" costs a
 * line, and a missing one costs the note.
 */
export interface PageUnseen {
  /**
   * Annotations whose words or marks a picture may not show: every sticky note; any
   * markup carrying a comment (in /Contents or as rich text in /RC); a popup holding the
   * words its parent does not; a FreeText note with no appearance of its own; and any
   * annotation PDFium cannot draw for want of an appearance (a named stamp, a line).
   */
  comments: number;
  /** File attachment and media annotations. */
  attachments: number;
  /** Text fields and combo boxes holding a value, which the picture clips to the field's box. */
  filledFields: number;
}

/**
 * Whether the page's type may be too small to read in its picture. A very wide or very
 * long page is scaled by its long edge, so its type shrinks (a 2,400 pt wide page read
 * "28" as "20"); a letter page can also carry type shrunk to fit. `smallPrint` is set by
 * either: the page under SMALL_PRINT_PX_PER_PT, or SMALL_GLYPHS_TO_FLAG characters in
 * the text layer drawn under SMALL_GLYPH_PX. A scan with no text layer is judged by its
 * page size only. A flagged page is read in pieces (CUL-3046, ruling a; `pieces`).
 */
export interface PageScale {
  pxPerPt: number;
  /** Text layer characters drawn under SMALL_GLYPH_PX tall. */
  smallGlyphs: number;
  smallPrint: boolean;
  /** How many pieces the page is read in: 1 unless it is small print (CUL-3046). */
  pieces: number;
}

/**
 * The piece a picture holds. `scale` above judges the whole page at its long edge, as a
 * single picture would draw it; this judges the piece as drawn. `smallPrint` here is the
 * residual: a page still too small at MAX_PX_PER_PT, which the summary names.
 */
export interface PieceInfo {
  index: number;
  count: number;
  pxPerPt: number;
  smallGlyphs: number;
  smallPrint: boolean;
}

/**
 * The provisional floor for `smallPrint`, 1.5 px per pt: 7 pt type is then 10.5 px tall.
 * A letter or A4 page at 1,568 px is 1.86 to 1.98; legal 1.56; tabloid 1.28 at 1,568 and
 * 2.10 at 2,576. A page under it is read in pieces (CUL-3046, ruling a).
 */
export const SMALL_PRINT_PX_PER_PT = 1.5;

/**
 * The same floor for one character: a character's loose box is about its type size, so
 * 7 pt at 1.5 px per pt is 10.5 px. Provisional with the page floor above.
 */
export const SMALL_GLYPH_PX = 10.5;

/**
 * PDFium's loose character box against the type it holds, measured (adversarial passes 1 and 2
 * on CUL-3029): Helvetica 1.169, Carlito, DejaVu and FreeSans 1.00, Liberation Sans 0.94,
 * Liberation Mono 0.86, Caladea 1.12, JetBrains Mono 1.32. Heights are divided by the LARGEST
 * seen, with room, so no measured font's small print reads as larger than it is; a font whose
 * box is closer to its size reads as smaller type here, which errs loud (an extra piece or an
 * extra "small print" line). Per character font size would need a PDFium rebuild.
 */
export const LOOSE_BOX_PER_PT = 1.35;

/** Enough small characters to be content rather than one stray superscript. */
export const SMALL_GLYPHS_TO_FLAG = 10;

/**
 * The closest a small print page is drawn (CUL-3046, ruling a). A letter page at 4 px per
 * pt is 2,448 x 3,168 px, six pieces at 1,568: 2.6 pt type reaches the 10.5 px floor.
 * Smaller type than that is read at this scale and flagged, never dropped.
 */
export const MAX_PX_PER_PT = 4;

/** Every piece counts against the summary's 20 pictures, so one page never takes more. */
export const MAX_PIECES_PER_PAGE = 20;

/**
 * Neighbouring pieces share this many px. Pieces stacked top to bottom then hold every line
 * whole in at least one; pieces side by side do NOT (a line runs across them), so a page cut
 * into columns reports `split` and the summary names it (adversarial pass 1 on CUL-3029).
 */
export const PIECE_OVERLAP_PX = 96;

/** Pages read per PDF (spec §4.4): `inspectPdf` reports the pieces of these only. */
export const PAGES_READ = 10;

export type PdfPagePicture =
  | {
    ok: true;
    pageNumber: number;
    pageCount: number;
    width: number;
    height: number;
    jpeg: Uint8Array;
    unseen: PageUnseen;
    scale: PageScale;
    piece: PieceInfo;
  }
  | { ok: false; refusal: PdfRefusal };

/** The same page before encoding: RGBA, row major, 4 bytes a pixel. The tests read it. */
export type PdfPageRgba =
  | {
    ok: true;
    pageNumber: number;
    pageCount: number;
    width: number;
    height: number;
    rgba: Uint8Array;
    unseen: PageUnseen;
    scale: PageScale;
    piece: PieceInfo;
  }
  | { ok: false; refusal: PdfRefusal };

// ── PDFium constants (fpdfview.h, fpdf_annot.h) ─────────────────────────────────────

const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10;
/**
 * The pinned render flags. FPDF_ANNOT draws annotations' appearances (FreeText, stamps,
 * highlights). FPDF_REVERSE_BYTE_ORDER makes the bitmap RGBA for the encoder. No
 * FPDF_LCD_TEXT: subpixel text puts coloured fringes on every glyph of a picture that a
 * model, not an LCD, reads. Forms are drawn by a second pass, FPDF_FFLDraw, below.
 */
export const RENDER_FLAGS = FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER;
const FORM_FLAGS = RENDER_FLAGS & ~FPDF_ANNOT;

const FPDFBITMAP_BGRA = 4;
const WHITE = 0xffffffff;

const FPDF_ERR_PASSWORD = 4;
const FPDF_ERR_SECURITY = 5;

const FORMTYPE_XFA_FULL = 2;
const FORMTYPE_XFA_FOREGROUND = 3;
const FPDF_FORMFIELD_COMBOBOX = 4;
const FPDF_FORMFIELD_LISTBOX = 5; // a selection can sit scrolled out of the drawn box
const FPDF_FORMFIELD_TEXTFIELD = 6;

const ANNOT_TEXT = 1; // a sticky note: only its icon is ever drawn
const ANNOT_LINK = 2; // the link's words are page content; its target is never drawn
const ANNOT_FREETEXT = 3; // drawn with FPDF_ANNOT on, when it has an appearance
const ANNOT_POPUP = 16; // the window of another annotation
const ANNOT_FILEATTACHMENT = 17;
const ANNOT_WIDGET = 20; // a form field: drawn by the form pass
/**
 * The markup PDFium draws from its own dictionary when the file gives no appearance
 * (measured by the adversarial pass: Square, Highlight, StrikeOut drawn; Stamp, Line,
 * Polygon not). Anything else with no appearance is counted as unseen.
 */
/** Sound, Movie, Screen, 3D and RichMedia: what is drawn is a poster; the media is unseen. */
const MEDIA = new Set([18, 19, 21, 25, 26]);
const DRAWN_WITHOUT_APPEARANCE = new Set([
  5, // Square
  6, // Circle
  9, // Highlight
  10, // Underline
  11, // Squiggly
  12, // StrikeOut
  15, // Ink
]);

/** FPDF_FORMFILLINFO is 34 pointer-sized slots in a wasm32 build; 256 bytes covers it. */
const FORM_INFO_BYTES = 256;

const JPEG_OPTIONS: MozJpegEncodeOptions = {
  quality: 80,
  baseline: false,
  arithmetic: false,
  progressive: false,
  optimize_coding: false,
  smoothing: 0,
  color_space: 3, // YCbCr: lab results flag values in colour, so pages stay in colour
  quant_table: 3,
  trellis_multipass: false,
  trellis_opt_zero: false,
  trellis_opt_table: false,
  trellis_loops: 1,
  auto_subsample: true,
  chroma_subsample: 2,
  separate_chroma_quality: false,
  chroma_quality: 75,
};

// ── the engines, started once per worker ────────────────────────────────────────────

interface Engines {
  pdfium: PdfiumModule;
  jpeg: MozJpegModule;
}

let engines: Promise<Engines> | null = null;

/**
 * The WASM files ship beside this module under static/, which is how a static file
 * reaches an Edge Function worker (spike §3). A failed start is not cached, so the next
 * call tries again rather than every call failing for the life of the worker.
 */
function startEngines(): Promise<Engines> {
  if (engines) return engines;
  const started = (async (): Promise<Engines> => {
    const [pdfiumWasm, jpegWasm] = await Promise.all([
      Deno.readFile(new URL('./static/pdfium.wasm', import.meta.url)),
      Deno.readFile(new URL('./static/mozjpeg_enc.wasm', import.meta.url)),
    ]);
    const pdfium = await PDFiumModule({ wasmBinary: pdfiumWasm, locateFile: () => '' });
    pdfium._FPDF_InitLibrary();
    const jpeg = await mozjpegFactory({ wasmBinary: jpegWasm, locateFile: () => '', noInitialRun: true });
    return { pdfium, jpeg };
  })();
  engines = started;
  started.catch(() => {
    if (engines === started) engines = null;
  });
  return started;
}

// ── the byte checks, before PDFium sees anything ────────────────────────────────────

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
/** Readers accept a header within the first 1,024 bytes; so does this sniff. */
const SNIFF_WINDOW = 1024;

function looksLikePdf(bytes: Uint8Array): boolean {
  const last = Math.min(bytes.length, SNIFF_WINDOW) - PDF_MAGIC.length;
  for (let i = 0; i <= last; i++) {
    let match = true;
    for (let j = 0; j < PDF_MAGIC.length; j++) {
      if (bytes[i + j] !== PDF_MAGIC[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function byteRefusal(bytes: Uint8Array): PdfRefusal | null {
  if (bytes.length > MAX_PDF_BYTES) return 'too_large';
  if (!looksLikePdf(bytes)) return 'not_pdf';
  return null;
}

// ── an open document, always closed ─────────────────────────────────────────────────

type Opened = { ok: true; doc: number } | { ok: false; refusal: PdfRefusal };

/**
 * Opens the bytes with no password, runs `use`, and frees everything whatever happens.
 * PDFium reads the buffer lazily, so it stays allocated until the document closes.
 */
async function withDocument<T>(
  bytes: Uint8Array,
  use: (m: PdfiumModule, doc: number) => T,
): Promise<T | { ok: false; refusal: PdfRefusal }> {
  const refused = byteRefusal(bytes);
  if (refused) return { ok: false, refusal: refused };
  const { pdfium: m } = await startEngines();
  const dataPtr = m.wasmExports.malloc(bytes.length);
  if (dataPtr === 0) throw new Error('render-pdf-page: out of memory for the file');
  try {
    m.HEAPU8.set(bytes, dataPtr);
    const opened = openDocument(m, dataPtr, bytes.length);
    if (!opened.ok) return opened;
    try {
      return use(m, opened.doc);
    } finally {
      m._FPDF_CloseDocument(opened.doc);
    }
  } finally {
    m.wasmExports.free(dataPtr);
  }
}

function openDocument(m: PdfiumModule, dataPtr: number, size: number): Opened {
  const doc = m._FPDF_LoadMemDocument(dataPtr, size, 0);
  if (doc !== 0) return { ok: true, doc };
  const error = m._FPDF_GetLastError();
  // An owner-only password (no user password) opens without asking, as in every viewer,
  // and is read. Only a file that asks for a password to open it is refused.
  if (error === FPDF_ERR_PASSWORD || error === FPDF_ERR_SECURITY) return { ok: false, refusal: 'locked' };
  return { ok: false, refusal: 'broken' };
}

// ── what a page holds that its picture cannot show ──────────────────────────────────

/** A C string in the WASM heap, freed by the caller. */
function cString(m: PdfiumModule, text: string): number {
  const bytes = new TextEncoder().encode(text + '\0');
  const ptr = m.wasmExports.malloc(bytes.length);
  if (ptr === 0) throw new Error('render-pdf-page: out of memory for a key');
  m.HEAPU8.set(bytes, ptr);
  return ptr;
}

interface AnnotKeys {
  contents: number;
  richText: number;
  appearance: number;
  parent: number;
}

function hasWords(m: PdfiumModule, annot: number, keys: AnnotKeys): boolean {
  // With no buffer PDFium returns the bytes needed, UTF-16LE plus a 2 byte terminator,
  // so more than 2 means some text.
  return m._FPDFAnnot_GetStringValue(annot, keys.contents, 0, 0) > 2 ||
    m._FPDFAnnot_GetStringValue(annot, keys.richText, 0, 0) > 2;
}

/** An annotation's /Contents as raw UTF-16LE, read only to compare; never sent anywhere. */
function contentsBytes(m: PdfiumModule, annot: number, keys: AnnotKeys): Uint8Array {
  const length = m._FPDFAnnot_GetStringValue(annot, keys.contents, 0, 0);
  if (length <= 2) return new Uint8Array();
  const buffer = m.wasmExports.malloc(length);
  if (buffer === 0) throw new Error('render-pdf-page: out of memory for an annotation string');
  try {
    m._FPDFAnnot_GetStringValue(annot, keys.contents, buffer, length);
    return m.HEAPU8.slice(buffer, buffer + length);
  } finally {
    m.wasmExports.free(buffer);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * A text field or combo box holding a value. Its picture shows only what fits the box: a
 * long entry is clipped, as in a viewer until the field is focused, and nothing here can
 * measure the overflow. So every filled one is counted, and the caller can say a long
 * entry may be cut off (CUL-3046 rules what it says).
 */
function filledField(m: PdfiumModule, form: number, annot: number): boolean {
  if (form === 0) return false;
  const type = m._FPDFAnnot_GetFormFieldType(form, annot);
  return (type === FPDF_FORMFIELD_TEXTFIELD || type === FPDF_FORMFIELD_COMBOBOX || type === FPDF_FORMFIELD_LISTBOX) &&
    m._FPDFAnnot_GetFormFieldValue(form, annot, 0, 0) > 2;
}

type AnnotKind = 'comment' | 'attachment' | 'none';

/**
 * The one rule for what a non-popup annotation adds to `unseen`. A popup asks the same
 * rule of its parent, so the two can never disagree (the second adversarial pass found
 * a popup dropped because its parent was judged by a different test).
 *
 * Loud by construction: every sticky note and every FreeText note with words counts,
 * drawn or not, because an appearance that exists can still draw nothing (an empty
 * stream, a zero box, a state with no /AS), and the words are in a viewer's comment list.
 */
function kindOf(m: PdfiumModule, annot: number, subtype: number, keys: AnnotKeys): AnnotKind {
  if (subtype === ANNOT_FILEATTACHMENT || MEDIA.has(subtype)) return 'attachment';
  if (subtype === ANNOT_WIDGET || subtype === ANNOT_LINK) return 'none';
  if (subtype === ANNOT_TEXT) return 'comment';
  if (hasWords(m, annot, keys)) return 'comment';
  if (subtype === ANNOT_FREETEXT) return 'none'; // no words: nothing to miss
  const drawn = m._FPDFAnnot_HasKey(annot, keys.appearance) !== 0;
  return !drawn && !DRAWN_WITHOUT_APPEARANCE.has(subtype) ? 'comment' : 'none';
}

/**
 * A popup with words counts unless its parent already counts as a comment AND carries
 * the same words: then the popup only repeats it. Different words, or a parent that
 * counts as an attachment or not at all, and the popup counts on its own.
 */
function popupCounts(m: PdfiumModule, popup: number, keys: AnnotKeys): boolean {
  if (!hasWords(m, popup, keys)) return false;
  const parent = m._FPDFAnnot_GetLinkedAnnot(popup, keys.parent);
  if (parent === 0) return true;
  try {
    const parentType = m._FPDFAnnot_GetSubtype(parent);
    if (parentType === ANNOT_POPUP || kindOf(m, parent, parentType, keys) !== 'comment') return true;
    return !sameBytes(contentsBytes(m, popup, keys), contentsBytes(m, parent, keys));
  } finally {
    m._FPDFPage_CloseAnnot(parent);
  }
}

function countUnseen(m: PdfiumModule, page: number, form: number): PageUnseen {
  const unseen: PageUnseen = { comments: 0, attachments: 0, filledFields: 0 };
  const count = m._FPDFPage_GetAnnotCount(page);
  if (count <= 0) return unseen;
  const allocated: number[] = [];
  try {
    const key = (k: string): number => {
      const ptr = cString(m, k);
      allocated.push(ptr);
      return ptr;
    };
    const keys: AnnotKeys = { contents: key('Contents'), richText: key('RC'), appearance: key('AP'), parent: key('Parent') };
    for (let i = 0; i < count; i++) {
      const annot = m._FPDFPage_GetAnnot(page, i);
      if (annot === 0) continue;
      try {
        const subtype = m._FPDFAnnot_GetSubtype(annot);
        if (subtype === ANNOT_POPUP) {
          if (popupCounts(m, annot, keys)) unseen.comments++;
          continue;
        }
        if (subtype === ANNOT_WIDGET) {
          if (filledField(m, form, annot)) unseen.filledFields++;
          continue;
        }
        const kind = kindOf(m, annot, subtype, keys);
        if (kind === 'comment') unseen.comments++;
        else if (kind === 'attachment') unseen.attachments++;
      } finally {
        m._FPDFPage_CloseAnnot(annot);
      }
    }
  } finally {
    for (const ptr of allocated) m.wasmExports.free(ptr);
  }
  return unseen;
}

/**
 * The type size, in pt, of every character in the text layer, smallest first (its loose box
 * height over LOOSE_BOX_PER_PT). Page size
 * alone misses a page whose content was shrunk to fit (a wide history printed onto letter
 * at a third of its size). A scan has no text layer, so this sees nothing there; an OCR
 * layer, where present, is placed over the glyphs and counts.
 */
function glyphHeights(m: PdfiumModule, page: number): number[] {
  const textPage = m._FPDFText_LoadPage(page);
  if (textPage === 0) return [];
  const box = m.wasmExports.malloc(16); // FS_RECTF: left, top, right, bottom, float32
  if (box === 0) {
    m._FPDFText_ClosePage(textPage);
    throw new Error('render-pdf-page: out of memory for a character box');
  }
  try {
    const heights: number[] = [];
    const chars = m._FPDFText_CountChars(textPage);
    for (let i = 0; i < chars; i++) {
      if (!m._FPDFText_GetLooseCharBox(textPage, i, box)) continue;
      const rect = new DataView(m.HEAPU8.buffer, box, 16); // read fresh: the heap may grow
      const height = Math.abs(rect.getFloat32(4, true) - rect.getFloat32(12, true));
      if (height > 0) heights.push(height / LOOSE_BOX_PER_PT);
    }
    return heights.sort((a, b) => a - b);
  } finally {
    m.wasmExports.free(box);
    m._FPDFText_ClosePage(textPage);
  }
}

/** Characters drawn under SMALL_GLYPH_PX tall at this scale. */
function smallAt(heights: readonly number[], pxPerPt: number): number {
  let n = 0;
  for (const h of heights) {
    if (h * pxPerPt < SMALL_GLYPH_PX) n++;
    else break; // sorted: every later one is taller
  }
  return n;
}

function isSmallPrint(heights: readonly number[], pxPerPt: number): { smallGlyphs: number; smallPrint: boolean } {
  const smallGlyphs = smallAt(heights, pxPerPt);
  return { smallGlyphs, smallPrint: pxPerPt < SMALL_PRINT_PX_PER_PT || smallGlyphs >= SMALL_GLYPHS_TO_FLAG };
}

/**
 * Small print LEFT on a piece as drawn: the page still under the floor, or ANY character
 * under it. Tiling waits for SMALL_GLYPHS_TO_FLAG (one stray superscript must not cut a
 * page up), but naming does not: a two character "ER" in 2 pt type is a warning the picture
 * may not carry, so the summary says so (the loud stopgap while the threshold is ruled).
 */
function smallPrintLeft(heights: readonly number[], pxPerPt: number): { smallGlyphs: number; smallPrint: boolean } {
  const smallGlyphs = smallAt(heights, pxPerPt);
  return { smallGlyphs, smallPrint: pxPerPt < SMALL_PRINT_PX_PER_PT || smallGlyphs > 0 };
}

// ── pieces: a page too small to read is read in parts (CUL-3046, ruling a) ──────────

/**
 * The scale a small print page is read at: the floor for the page (1.5 px per pt) and the
 * scale at which the SMALL_GLYPHS_TO_FLAG-th smallest character reaches SMALL_GLYPH_PX, so
 * fewer than SMALL_GLYPHS_TO_FLAG stay small. Capped at MAX_PX_PER_PT: a stray 0.5 pt mark
 * must not cut a letter page into dozens of pieces. A page still small at the cap is read
 * at the cap and says so (`piece.smallPrint`), never dropped.
 */
function targetScale(heights: readonly number[]): number {
  const kth = heights.length >= SMALL_GLYPHS_TO_FLAG ? heights[SMALL_GLYPHS_TO_FLAG - 1] : 0;
  // A hair over, so the k-th character lands on the floor, not a float's width under it.
  const byGlyph = kth > 0 ? (SMALL_GLYPH_PX / kth) * (1 + 1e-6) : 0;
  return Math.min(MAX_PX_PER_PT, Math.max(SMALL_PRINT_PX_PER_PT, byGlyph));
}

/** One axis cut into `n` spans of at most `edge` px, each overlapping the next by PIECE_OVERLAP_PX. */
function spans(total: number, edge: number): { count: number; size: number; starts: number[] } {
  if (total <= edge) return { count: 1, size: total, starts: [0] };
  const count = Math.ceil((total - PIECE_OVERLAP_PX) / (edge - PIECE_OVERLAP_PX));
  const size = Math.min(edge, Math.ceil((total + (count - 1) * PIECE_OVERLAP_PX) / count));
  const starts = Array.from({ length: count }, (_, i) => Math.round((i * (total - size)) / (count - 1)));
  return { count, size, starts };
}

export interface PieceGrid {
  /** The scale the pieces are drawn at, px per pt. */
  pxPerPt: number;
  /** The whole page at that scale. */
  fullWidth: number;
  fullHeight: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
  xs: number[];
  ys: number[];
}

/**
 * How a page is cut. A page that is not small print is one piece: the whole page at its
 * long edge, as before. A small print page is drawn at targetScale and cut into a grid of
 * pieces no longer than the long edge, overlapping; a line is whole in at least one piece
 * only when the grid is one column wide (`split` names the other case). The grid never passes MAX_PIECES_PER_PAGE: past it the scale steps down,
 * and a page still small at that scale says so.
 */
export function pieceGrid(widthPt: number, heightPt: number, heights: readonly number[], longEdge: LongEdge): PieceGrid {
  const whole = longEdge / Math.max(widthPt, heightPt);
  const make = (pxPerPt: number): PieceGrid => {
    const fullWidth = Math.max(1, Math.round(widthPt * pxPerPt));
    const fullHeight = Math.max(1, Math.round(heightPt * pxPerPt));
    const x = spans(fullWidth, longEdge);
    const y = spans(fullHeight, longEdge);
    return { pxPerPt, fullWidth, fullHeight, cols: x.count, rows: y.count, width: x.size, height: y.size, xs: x.starts, ys: y.starts };
  };
  if (!isSmallPrint(heights, whole).smallPrint) return make(whole);
  let t = Math.max(whole, targetScale(heights));
  let grid = make(t);
  while (grid.cols * grid.rows > MAX_PIECES_PER_PAGE && t > whole) {
    t = Math.max(whole, t * 0.9);
    grid = make(t);
  }
  return grid;
}

// ── one page to pixels ──────────────────────────────────────────────────────────────

/**
 * The form environment for one page: FPDF_FORMFILLINFO version 2, every callback null, so
 * forms are drawn and read and nothing is scripted (this PDFium build has V8 and XFA off).
 * Returns 0 for the form handle when the document has none to fill.
 */
function withForm<T>(m: PdfiumModule, doc: number, page: number, use: (form: number) => T): T {
  const formInfo = m.wasmExports.malloc(FORM_INFO_BYTES);
  if (formInfo === 0) throw new Error('render-pdf-page: out of memory for the form environment');
  let form = 0;
  try {
    m.HEAPU8.fill(0, formInfo, formInfo + FORM_INFO_BYTES);
    new DataView(m.HEAPU8.buffer).setUint32(formInfo, 2, true);
    form = m._FPDFDOC_InitFormFillEnvironment(doc, formInfo);
    if (form !== 0) m._FORM_OnAfterLoadPage(page, form);
    return use(form);
  } finally {
    if (form !== 0) {
      m._FORM_OnBeforeClosePage(page, form);
      m._FPDFDOC_ExitFormFillEnvironment(form);
    }
    m.wasmExports.free(formInfo);
  }
}

/**
 * One piece of the page: the page drawn at fullWidth x fullHeight, of which the bitmap
 * holds the width x height window at (x, y). PDFium clips to the bitmap, so the whole page
 * is never allocated. A single piece is the whole page at (0, 0).
 */
function drawPage(
  m: PdfiumModule,
  page: number,
  form: number,
  width: number,
  height: number,
  window: { x: number; y: number; fullWidth: number; fullHeight: number } = { x: 0, y: 0, fullWidth: width, fullHeight: height },
): Uint8Array {
  const stride = width * 4;
  const pixels = m.wasmExports.malloc(stride * height);
  if (pixels === 0) throw new Error('render-pdf-page: out of memory for the page bitmap');
  let bitmap = 0;
  try {
    bitmap = m._FPDFBitmap_CreateEx(width, height, FPDFBITMAP_BGRA, pixels, stride);
    if (bitmap === 0) throw new Error('render-pdf-page: PDFium could not create the bitmap');
    m._FPDFBitmap_FillRect(bitmap, 0, 0, width, height, WHITE);
    const { x, y, fullWidth, fullHeight } = window;
    m._FPDF_RenderPageBitmap(bitmap, page, -x, -y, fullWidth, fullHeight, 0, RENDER_FLAGS);
    if (form !== 0) m._FPDF_FFLDraw(form, bitmap, page, -x, -y, fullWidth, fullHeight, 0, FORM_FLAGS);
    // A copy, so the picture survives the next call growing or reusing the heap.
    return m.HEAPU8.slice(pixels, pixels + stride * height);
  } finally {
    if (bitmap !== 0) m._FPDFBitmap_Destroy(bitmap);
    m.wasmExports.free(pixels);
  }
}

// ── the seam ────────────────────────────────────────────────────────────────────────

/** The refusals an opened document can still earn, or its page count. */
function documentPages(m: PdfiumModule, doc: number): { ok: true; pageCount: number } | { ok: false; refusal: PdfRefusal } {
  // Both XFA kinds are refused. A dynamic form draws only a "please wait" page, and this
  // build cannot always tell the two apart (an indirect /NeedsRendering reads as static),
  // so a static XFA form with a real fallback is refused too: loud, never silent.
  const formType = m._FPDF_GetFormType(doc);
  if (formType === FORMTYPE_XFA_FULL || formType === FORMTYPE_XFA_FOREGROUND) return { ok: false, refusal: 'xfa_form' };
  const pageCount = m._FPDF_GetPageCount(doc);
  if (pageCount <= 0) return { ok: false, refusal: 'empty' };
  return { ok: true, pageCount };
}

/** A loaded page's size in pt (after /Rotate) and its glyph heights, or null when it is broken. */
function measure(m: PdfiumModule, page: number): { widthPt: number; heightPt: number; heights: number[] } | null {
  // Both sizes already account for the page's /Rotate, so a rotated page comes out the
  // way a viewer shows it.
  const widthPt = m._FPDF_GetPageWidthF(page);
  const heightPt = m._FPDF_GetPageHeightF(page);
  if (!(widthPt > 0) || !(heightPt > 0)) return null;
  return { widthPt, heightPt, heights: glyphHeights(m, page) };
}

/**
 * Page count, embedded files, the refusals, and how many pieces each of the first
 * PAGES_READ pages is read in, without drawing anything. The caller plans its picture
 * budget from this before a single picture is made (spec §4.4).
 */
export function inspectPdf(bytes: Uint8Array, longEdge: LongEdge = 1568): Promise<PdfInspection> {
  if (!(LONG_EDGES as readonly number[]).includes(longEdge)) {
    throw new RangeError(`render-pdf-page: long edge ${longEdge} is not one of ${LONG_EDGES.join(', ')}`);
  }
  return withDocument(bytes, (m, doc): PdfInspection => {
    const pages = documentPages(m, doc);
    if (!pages.ok) return pages;
    const read: { pageNumber: number; pieces: number; smallPrint: boolean; split: boolean }[] = [];
    for (let n = 1; n <= Math.min(pages.pageCount, PAGES_READ); n++) {
      const page = m._FPDF_LoadPage(doc, n - 1);
      if (page === 0) return { ok: false, refusal: 'broken' };
      try {
        const size = measure(m, page);
        if (!size) return { ok: false, refusal: 'broken' };
        const grid = pieceGrid(size.widthPt, size.heightPt, size.heights, longEdge);
        read.push({
          pageNumber: n,
          pieces: grid.cols * grid.rows,
          smallPrint: smallPrintLeft(size.heights, grid.pxPerPt).smallPrint,
          split: grid.cols > 1,
        });
      } finally {
        m._FPDF_ClosePage(page);
      }
    }
    return { ok: true, pageCount: pages.pageCount, embeddedFiles: Math.max(0, m._FPDFDoc_GetAttachmentCount(doc)), pages: read };
  });
}

function assertArgs(pageNumber: number, longEdge: LongEdge, piece: number): void {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new RangeError(`render-pdf-page: page ${pageNumber} is not a page number (they start at 1)`);
  }
  if (!Number.isInteger(piece) || piece < 1) {
    throw new RangeError(`render-pdf-page: piece ${piece} is not a piece number (they start at 1)`);
  }
  if (!(LONG_EDGES as readonly number[]).includes(longEdge)) {
    throw new RangeError(`render-pdf-page: long edge ${longEdge} is not one of ${LONG_EDGES.join(', ')}`);
  }
}

/**
 * One piece of one page, 1-based, as RGBA. A page that is not small print is one piece,
 * the whole page. A page or piece number past the end is the caller's bug (it has the
 * counts from inspectPdf) and throws; a file that cannot be read is a refusal.
 */
export async function renderPdfPageRgba(
  bytes: Uint8Array,
  pageNumber: number,
  longEdge: LongEdge = 1568,
  pieceNumber = 1,
): Promise<PdfPageRgba> {
  assertArgs(pageNumber, longEdge, pieceNumber);
  return await withDocument(bytes, (m, doc): PdfPageRgba => {
    const pages = documentPages(m, doc);
    if (!pages.ok) return pages;
    const { pageCount } = pages;
    if (pageNumber > pageCount) {
      throw new RangeError(`render-pdf-page: page ${pageNumber} of a ${pageCount} page file`);
    }
    const page = m._FPDF_LoadPage(doc, pageNumber - 1);
    if (page === 0) return { ok: false, refusal: 'broken' };
    try {
      const size = measure(m, page);
      if (!size) return { ok: false, refusal: 'broken' };
      const whole = longEdge / Math.max(size.widthPt, size.heightPt);
      const grid = pieceGrid(size.widthPt, size.heightPt, size.heights, longEdge);
      const count = grid.cols * grid.rows;
      if (pieceNumber > count) {
        throw new RangeError(`render-pdf-page: piece ${pieceNumber} of a ${count} piece page`);
      }
      const scale: PageScale = { pxPerPt: whole, ...isSmallPrint(size.heights, whole), pieces: count };
      const piece: PieceInfo = { index: pieceNumber, count, pxPerPt: grid.pxPerPt, ...smallPrintLeft(size.heights, grid.pxPerPt) };
      // Row by row, left to right: the order a reader takes the page in.
      const col = (pieceNumber - 1) % grid.cols;
      const row = Math.floor((pieceNumber - 1) / grid.cols);
      const window = { x: grid.xs[col], y: grid.ys[row], fullWidth: grid.fullWidth, fullHeight: grid.fullHeight };
      const { width, height } = grid;
      const { unseen, rgba } = withForm(m, doc, page, (form) => ({
        unseen: countUnseen(m, page, form),
        rgba: drawPage(m, page, form, width, height, window),
      }));
      return { ok: true, pageNumber, pageCount, width, height, rgba, unseen, scale, piece };
    } finally {
      m._FPDF_ClosePage(page);
    }
  });
}

/** One piece of one page, 1-based, as a JPEG at the given long edge. */
export async function renderPdfPage(
  bytes: Uint8Array,
  pageNumber: number,
  longEdge: LongEdge = 1568,
  pieceNumber = 1,
): Promise<PdfPagePicture> {
  const page = await renderPdfPageRgba(bytes, pageNumber, longEdge, pieceNumber);
  if (!page.ok) return page;
  const { jpeg } = await startEngines();
  const encoded = jpeg.encode(page.rgba, page.width, page.height, JPEG_OPTIONS);
  return {
    ok: true,
    pageNumber: page.pageNumber,
    pageCount: page.pageCount,
    width: page.width,
    height: page.height,
    jpeg: encoded,
    unseen: page.unseen,
    scale: page.scale,
    piece: page.piece,
  };
}
