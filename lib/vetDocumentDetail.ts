// Vet Files — the document detail read model (B-478 VF-4).
// Spec: docs/nyx-vet-files-requirements.md §4.3 / §4.4 / §8. Design authority:
// docs/culprit-vet-files-mockups.html round 2.1 (E-img-r2 / E-pdf-r2).
//
// VF-1 shipped the write contract, VF-2 the library read, VF-3 the capture path.
// This is the last read model: one DOCUMENT, all of its pages, and the four things
// the detail screen can change about it. The screen (app/vet-document/[id].tsx)
// owns the viewer, the sheets and the share sheet; everything checkable without a
// device lives here.
//
// Two things in this file are the whole reason it is separately testable:
//
//   1. **D7.** Nothing here writes to `vet_visits`. The link is one column on the
//      DOCUMENT, and vetDocumentDetail.test.ts proves against a real database that
//      linking, unlinking and re-linking leave every `vet_visits` row byte-identical
//      — because the vet report's scope cascade keys its first rung off
//      `vet_visits.visited_at`, so a link that minted or moved a visit would move
//      the window of every report generated afterwards.
//   2. **The visit picker is conditional.** `readVetVisitOptions` returning [] is
//      the signal the row must not render at all (round-2 ruling). Visits have no
//      browse surface in this app yet, so an empty picker reads as broken software
//      rather than as an empty list.

import { getDb } from './db';
import { onPhoneUri } from './localFile';
import { persistRemoteObject } from './storage';
import {
  VET_DOCUMENT_KINDS,
  VET_DOCUMENT_DEFAULT_KIND,
  type VetDocumentKind,
} from './vetDocuments';
import {
  VET_DOCUMENT_KIND_LABELS,
  formatVetDocumentDate,
  defaultVetDocumentTitle,
  localDayStemOf,
} from './vetDocumentLibrary';

// ── The document ─────────────────────────────────────────────────────────────

// Every page of one document, cover first. Soft-deleted rows are excluded rather
// than carried with a flag: the detail screen is only ever reached from the live
// library, and an empty result IS the "this document is gone" state (deleted here,
// or deleted on another device and hydrated in while this screen was open).
// `id` breaks a created_at tie (a copy to another pet stamps every row alike) the way
// summarize-visit's group read does, so a summary's "PDF 2" is the second PDF here (CUL-3068).
export const DETAIL_VET_DOCUMENT_QUERY =
  `SELECT id, pet_id, document_group_id, kind, title, document_date, notes,
          vet_visit_id, source, source_filename,
          local_uri, storage_path, mime_type, page_index, created_at
   FROM vet_documents
   WHERE document_group_id = ? AND deleted_at IS NULL
   ORDER BY page_index, created_at, id`;

/** One row of the group, straight off SQLite. */
export interface VetDocumentPageRow {
  id: string;
  pet_id: string;
  document_group_id: string;
  kind: string;
  title: string | null;
  document_date: string | null;
  notes: string | null;
  vet_visit_id: string | null;
  /** D10 provenance: 'camera' | 'photo_library' | 'files'. Absent on rows read before CUL-3075. */
  source?: string | null;
  source_filename: string | null;
  local_uri: string;
  storage_path: string;
  mime_type: string;
  page_index: number;
  created_at: string;
}

export interface VetDocumentPage {
  id: string;
  pageIndex: number;
  storagePath: string;
  /** '' for a hydrated page whose bytes live only in Storage (VF-1 convention). */
  localUri: string;
  /**
   * This FILE's own type and name (CUL-3076). An entry can hold a photo and then a PDF, or two
   * PDFs (#1700), so the cover's facts are wrong for every file after the first: the screen
   * reads these off the page it shows, never off the document.
   */
  isPdf: boolean;
  sourceFilename: string | null;
  /** How the file arrived (D10), so a photo row says "Taken" only for a camera capture. */
  source: string | null;
  /** When the file was saved (an instant, UTC). */
  createdAt: string;
}

export interface VetDocumentDetail {
  groupId: string;
  petId: string;
  /** Owner's title, or the rendered default. Never empty. */
  title: string;
  /** Drives the quieter title weight and the ⋯ menu's Rename wording. */
  untitled: boolean;
  kind: VetDocumentKind;
  /** null ⇒ the row renders its "Add type" placeholder, never a chip reading "Other". */
  kindLabel: string | null;
  /** 'YYYY-MM-DD' — the date ON the paper, or null if the document carries none. */
  documentDate: string | null;
  dateLabel: string;
  notes: string | null;
  vetVisitId: string | null;
  /**
   * B-546 — the filename the document arrived with, or null.
   *
   * Unlike the library row's `fileLabel`, this is exposed WHATEVER the title is.
   * The list can afford to drop it once a name exists (the name has done the
   * disambiguating there); this screen is where the owner confirms they are about
   * to hand a vet the right file, and "which PDF is this, actually" is a question
   * a typed name can't answer.
   */
  sourceFilename: string | null;
  /**
   * The cover's type. A per-file read (the filename line, the share) takes the page's own
   * `isPdf` and `sourceFilename` instead: an entry can mix a photo and a PDF (CUL-3076).
   */
  isPdf: boolean;
  pages: VetDocumentPage[];
}

function asKind(raw: string): VetDocumentKind {
  return (VET_DOCUMENT_KINDS as readonly string[]).includes(raw)
    ? (raw as VetDocumentKind)
    : VET_DOCUMENT_DEFAULT_KIND;
}

function filenameOf(row: VetDocumentPageRow): string | null {
  return row.source_filename?.trim() ? row.source_filename.trim() : null;
}

// Rows in, one document out. Returns null for an empty group, which the screen
// reads as "gone" — see the query note.
//
// Every per-document fact is taken from the COVER (rows[0], i.e. the lowest
// page_index) rather than from whichever row SQLite happened to hand back first.
// The group writes in vetDocumentLibrary keep all pages in step, so in practice
// they agree; taking them from one named row means a partially-applied write
// (an update interrupted mid-transaction, a half-hydrated group) renders as page 1
// rather than as an arbitrary mixture of pages.
export function buildVetDocumentDetail(
  rows: VetDocumentPageRow[],
  now: Date = new Date(),
): VetDocumentDetail | null {
  const cover = rows[0];
  if (!cover) return null;

  const kind = asKind(cover.kind);
  const dateLabel = formatVetDocumentDate(cover.document_date ?? localDayStemOf(cover.created_at), now);
  // Same rule as the library row: '' or '   ' counts as untitled, because an owner
  // who clears the Name field is asking for the default back, not for a blank.
  const owned = cover.title?.trim() ? cover.title.trim() : null;
  const notes = cover.notes?.trim() ? cover.notes.trim() : null;

  return {
    groupId: cover.document_group_id,
    petId: cover.pet_id,
    title: owned ?? defaultVetDocumentTitle(dateLabel),
    untitled: owned == null,
    kind,
    kindLabel: kind === VET_DOCUMENT_DEFAULT_KIND ? null : VET_DOCUMENT_KIND_LABELS[kind],
    documentDate: cover.document_date,
    dateLabel,
    notes,
    vetVisitId: cover.vet_visit_id,
    sourceFilename: filenameOf(cover),
    isPdf: cover.mime_type === 'application/pdf',
    pages: rows.map((r) => ({
      id: r.id,
      pageIndex: r.page_index,
      storagePath: r.storage_path,
      localUri: r.local_uri ?? '',
      isPdf: r.mime_type === 'application/pdf',
      sourceFilename: filenameOf(r),
      source: r.source ?? null,
      createdAt: r.created_at,
    })),
  };
}

export async function readVetDocumentDetail(
  groupId: string,
  now: Date = new Date(),
): Promise<VetDocumentDetail | null> {
  const db = getDb();
  const rows = await db.getAllAsync<VetDocumentPageRow>(DETAIL_VET_DOCUMENT_QUERY, [groupId]);
  // A path whose file is gone reads as not on this phone, so the page is fetched again (CUL-3372).
  return buildVetDocumentDetail(rows.map((r) => ({ ...r, local_uri: onPhoneUri(r.local_uri) })), now);
}

// ── The files in an entry (CUL-3075) ─────────────────────────────────────────
//
// An entry can hold a photo and then a PDF, or two PDFs (#1700), and the document screen lists
// them so every file can be opened (mock round 4, R4a / R4b, PM ruling B). One rule makes the
// rows: each PDF is a file of its own, and each unbroken run of photo pages is one file (a
// three-page discharge sheet is one paper, paged through in the photo viewer).
//
// The PDFs are numbered the way the visit summary numbers them, so the "PDF 2" a summary note
// names is the "PDF 2" row here. summarize-visit counts an entry's PDFs in its read order
// (page_index, created_at, id: DETAIL_VET_DOCUMENT_QUERY's order) and labels them only when
// there is more than one; vetDocumentDetail.test.ts drives the server's own drawSummary to hold
// the two in step. PDFs and photo runs are counted apart: a photo never takes a PDF's number.

export interface EntryFile {
  /** The file's first page in `detail.pages`: the index the viewer and the screen move to. */
  start: number;
  /** Pages in this file: 1 for a PDF, the run's length for photos. */
  count: number;
  isPdf: boolean;
  /** "PDF 2", "PDF" (the entry's only PDF), "Photo", "Photo · 2 pages", "Photo 2" (one of two photo runs). */
  label: string;
  /** The first page's row id: a stable key. */
  id: string;
}

export function entryFiles(pages: readonly VetDocumentPage[]): EntryFile[] {
  const out: EntryFile[] = [];
  pages.forEach((p, i) => {
    const last = out[out.length - 1];
    if (!p.isPdf && last && !last.isPdf && last.start + last.count === i) {
      last.count += 1;
      return;
    }
    out.push({ start: i, count: 1, isPdf: p.isPdf, label: '', id: p.id });
  });
  // Numbers only when there is more than one of a kind, each kind counted apart: a photo never
  // takes a PDF's number. Two photo runs in one entry are numbered too (CUL-3084, PM ruling c),
  // so a page added to a photo beside a PDF that could not join it, or an entry an earlier
  // build split, never shows two rows that read the same.
  const pdfCount = out.filter((f) => f.isPdf).length;
  const photoCount = out.length - pdfCount;
  let pdfN = 0;
  let photoN = 0;
  for (const f of out) {
    if (f.isPdf) {
      pdfN += 1;
      f.label = pdfCount > 1 ? `PDF ${pdfN}` : 'PDF';
    } else {
      photoN += 1;
      const name = photoCount > 1 ? `Photo ${photoN}` : 'Photo';
      f.label = f.count > 1 ? `${name} · ${f.count} pages` : name;
    }
  }
  return out;
}

/** The file holding page `index`, or null for an index past the entry. */
export function entryFileAt(files: readonly EntryFile[], index: number): EntryFile | null {
  return files.find((f) => index >= f.start && index < f.start + f.count) ?? null;
}

/**
 * A row's second line: a PDF's own filename; a photo's day. "Taken" only for a camera capture:
 * a photo picked from the library was taken whenever it was, and the app knows only when it was
 * added (Team call, CUL-3075). A file with neither falls back to the day it was added.
 */
export function entryFileDetail(page: VetDocumentPage, now: Date = new Date()): string {
  if (page.isPdf && page.sourceFilename) return page.sourceFilename;
  const day = formatVetDocumentDate(localDayStemOf(page.createdAt), now);
  if (!day) return page.isPdf ? 'PDF' : 'Photo';
  return !page.isPdf && page.source === 'camera' ? `Taken ${day}` : `Added ${day}`;
}

// ── The conditional visit link (§4.2, round-2 ruling) ────────────────────────

export interface VetVisitRow {
  id: string;
  visited_at: string;
  clinic_name: string | null;
  vet_name: string | null;
  reason: string | null;
}

export interface VetVisitOption {
  id: string;
  /** "Jul 14 — Lakeview Animal Clinic" (mock E-pdf-r2). */
  label: string;
}

// Newest first: an owner linking a lab PDF is almost always linking it to the visit
// it came from, which is the most recent one. Capped because this feeds a picker,
// not an archive — and there is no visit browse surface to page through.
// CUL-899 VV-1 — `deleted_at IS NULL`: a visit the owner has removed must not be
// offerable as a filing target. Without it a lab result could be linked to a deleted
// visit, and because the link is ON DELETE SET NULL rather than a hard constraint,
// the document would simply lose its link later with nothing to explain why.
// visit-read: anyContact — a document can be filed under any contact (spec §4.3, R2).
export const VET_VISIT_OPTIONS_QUERY =
  `SELECT id, visited_at, clinic_name, vet_name, reason
   FROM vet_visits
   WHERE pet_id = ? AND deleted_at IS NULL
   ORDER BY visited_at DESC, created_at DESC
   LIMIT 50`;

// `visited_at` is written as a calendar day 'YYYY-MM-DD' (every screen that writes a
// visit passes a `localDateKey` day), so formatVetDocumentDate's hand-parse is
// correct for it and no UTC→local conversion applies — there is no time to shift.
//
// The trailing half degrades through what the visit actually recorded: the clinic
// is the filing cue an owner scans for, the vet's name is the next best, the reason
// is a last resort, and a bare date is honest when the visit carries nothing else.
// Never "Untitled visit" — that reads as a broken row rather than a sparse one.
export function formatVetVisitOption(row: VetVisitRow, now: Date = new Date()): VetVisitOption {
  const when = formatVetDocumentDate(row.visited_at, now);
  const who = row.clinic_name?.trim() || row.vet_name?.trim() || row.reason?.trim() || '';
  return {
    id: row.id,
    label: when && who ? `${when} — ${who}` : when || who || 'Vet visit',
  };
}

// [] is meaningful: it is the signal that the visit-link row must not render at
// all. See the file header.
export async function readVetVisitOptions(
  petId: string,
  now: Date = new Date(),
): Promise<VetVisitOption[]> {
  const db = getDb();
  const rows = await db.getAllAsync<VetVisitRow>(VET_VISIT_OPTIONS_QUERY, [petId]);
  return rows.map((r) => formatVetVisitOption(r, now));
}

// ── Sharing (§4.3 — the ER moment) ───────────────────────────────────────────

// A clinic-filable filename, same shape and same reasoning as reportPdfFilename in
// lib/pdf.ts: the vet receives this in Mail or Messages and files it by name, so
// "IMG_4471.jpg" is a worse artifact than the same bytes called
// "Pixel-lab-result-2026-07-14.jpg". Sanitised because a pet named "Mr. O'Malley /2"
// must never produce a path-breaking filename.
//
// ── B-587: WHAT NAMES THE DOCUMENT, IN ORDER ────────────────────────────────
//
//   owner's title  →  the source filename's stem  →  the kind  →  "document"
//
// The middle rung is new (PM-ratified 2026-07-29) and it is what closes B-546 end
// to end. Before it, this function fell straight from title to kind — and BOTH of
// those default at capture, so `untitled + kind = 'other'` is not an edge case, it
// is what every document is until the owner does two optional things. The result
// was that an owner could read "CBC-Pixel-2026-07-14.pdf" on the detail screen to
// check they had the right PDF, tap Send, and hand the vet
// "Pixel-other-2026-07-14.pdf". B-546's whole thesis is that the app had the name
// and dropped it on the floor; this was the last place it still did, at the one
// action §4.3 calls "the single most important affordance after viewing".
//
// `other` no longer reaches the name at all. Every other surface in this feature
// treats it as an ABSENCE — the library row renders it as a dashed invitation, never
// as a chip reading "Other" (see buildVetLibraryRow) — so letting it become an
// assertion inside a clinical filename was the one place it changed meaning.
//
// Two "don't say it twice" rules, because the stem is a string someone else wrote
// and it routinely already contains what we were about to append:
//
//   • the PET PREFIX is dropped when the name already starts with it. A PIMS export
//     is very often "Pixel-CBC-2026-07-14.pdf" — prefixing again gives
//     "Pixel-Pixel-CBC-…", which reads as a bug in the app that produced it.
//   • the DATE SUFFIX is dropped when the name already contains that date. Same
//     reason, same shape. When the stem carries no date ("bloodwork.pdf") the date
//     is still appended, because a vet filing the artifact wants it.
//
// Both rules apply to a typed TITLE too, not just to a stem — an owner who types
// "Pixel bloodwork" gets the same courtesy, and one rule is easier to hold than two.
export function vetDocumentShareFilename(
  petName: string,
  detail: Pick<
    VetDocumentDetail,
    'kind' | 'documentDate' | 'isPdf' | 'title' | 'untitled' | 'sourceFilename'
  >,
  pageIndex = 0,
  pageCount = 1,
): string {
  const slug = (value: string, fallback: string) =>
    value.trim().replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || fallback;

  const name = slug(petName || '', 'pet');

  // The stem, i.e. the filename without its extension: the extension is decided
  // below by `isPdf` (the row's stored mime, which is the truth about the bytes),
  // and carrying the picked one through would let "labs.PDF" become "labs-PDF.pdf".
  // Only consulted for an untitled document — a title the owner typed always wins.
  const stem = detail.untitled
    ? slug((detail.sourceFilename ?? '').replace(/\.[^.]{1,8}$/, ''), '')
    : '';

  const what = !detail.untitled
    ? slug(detail.title, 'document')
    : stem
      // `other` is an absence, not a taxonomy value — see the header. Note that
      // slug()'s own fallback cannot do this job: 'other' slugs to a non-empty
      // 'other', so the fallback never fires and the word reaches the vet.
      || (detail.kind === VET_DOCUMENT_DEFAULT_KIND ? 'document' : slug(detail.kind, 'document'));

  // Slugged like every other component. `documentDate` is written only by the date
  // picker and by hydration from a Postgres DATE, so it cannot currently hold a
  // separator — but it was the one of four parts this function skipped, which made
  // the docstring's "sanitised" claim narrower than it read, and a value of
  // "2026-07-14/../../x" would have walked the staged copy out of its directory
  // (VF-6, found by rls-privacy-reviewer). Sanitising all four is cheaper than
  // maintaining the argument for why one is safe.
  const dated = detail.documentDate ? slug(detail.documentDate, 'dated') : '';
  const when = dated && !what.includes(dated) ? `-${dated}` : '';

  // Case-insensitive: a clinic exports "PIXEL-CBC.pdf" as readily as "Pixel-CBC.pdf",
  // and the duplicate reads the same either way.
  const lowerWhat = what.toLowerCase();
  const lowerName = name.toLowerCase();
  const prefix = lowerWhat === lowerName || lowerWhat.startsWith(`${lowerName}-`) ? '' : `${name}-`;

  // Multi-page documents share one page at a time (aggregate export is parked, §11),
  // so the page has to be in the name or the vet gets three files called the same
  // thing and no way to order them.
  const page = pageCount > 1 ? `-p${pageIndex + 1}` : '';
  const ext = detail.isPdf ? 'pdf' : 'jpg';
  return `${prefix}${what}${when}${page}.${ext}`;
}

// The share inputs for the file on screen (CUL-3076). The document's own facts (title, kind,
// date) name it; the FILE's facts (its filename stem, its type) come from the page, because the
// second file of an entry is not the first: a PDF after a photo sent with the cover's type went
// out as `.jpg` / `image/jpeg`, and a second PDF went out under the first one's filename.
export interface VetDocumentShareFacts {
  filename: string;
  mimeType: 'application/pdf' | 'image/jpeg';
  uti: 'com.adobe.pdf' | 'public.jpeg';
  isPdf: boolean;
}

export function vetDocumentPageShareFacts(
  petName: string,
  detail: VetDocumentDetail,
  pageIndex: number,
): VetDocumentShareFacts | null {
  const page = detail.pages[pageIndex];
  if (!page) return null;
  const filename = vetDocumentShareFilename(
    petName,
    { ...detail, isPdf: page.isPdf, sourceFilename: page.sourceFilename },
    pageIndex,
    detail.pages.length,
  );
  return page.isPdf
    ? { filename, mimeType: 'application/pdf', uti: 'com.adobe.pdf', isPdf: true }
    : { filename, mimeType: 'image/jpeg', uti: 'public.jpeg', isPdf: false };
}

// ── AC 12 — the offline read ─────────────────────────────────────────────────

// Adopt a downloaded copy as this device's local file.
//
// **This deliberately does NOT touch `updated_at` or `synced`.** `local_uri` is a
// local-only column: VF-1's push payload omits it and hydration never overwrites
// it, because it describes where THIS phone keeps the bytes and the server has no
// opinion about that. Re-queuing the row would push a no-op edit — and worse, it
// would bump `updated_at`, so under last-write-wins the mere act of LOOKING at a
// document on one device would beat a real rename made on another.
//
// Addresses one PAGE, not the group: pages are cached as they are opened, and a
// three-page thread the owner swiped twice through is legitimately half-cached.
export async function adoptVetDocumentLocalUri(pageId: string, localUri: string): Promise<void> {
  if (!localUri) return;
  const db = getDb();
  await db.runAsync('UPDATE vet_documents SET local_uri = ? WHERE id = ?', [localUri, pageId]);
}

// Cache one page's bytes on a successful full-size open (§8 AC 12 — Sam's ER case:
// concrete walls, no signal, a document uploaded from another device).
//
// The VF-2 feasibility pass recommended exactly this shape, and its virtue is that
// there is no new mechanism in it: the bytes go through persistCapture's durable
// directory, so the sign-out file wipe already covers them, and `local_uri` already
// wins over a signed URL everywhere it is read — so the library thumbnail starts
// rendering offline as a side effect of having opened the document once.
//
// Returns the durable path on success, null on any failure. Never throws: caching
// is a side effect of viewing, and a document the owner is looking at right now
// must not break because a background copy failed.
export async function cacheVetDocumentPage(
  page: Pick<VetDocumentPage, 'id' | 'storagePath' | 'localUri'>,
  signedUrl: string,
): Promise<string | null> {
  // Already local — nothing to fetch. (Also the common case: most documents were
  // captured on this device.)
  if (page.localUri) return page.localUri;
  if (!signedUrl) return null;
  // The object key's own basename, which is `{document_id}.{ext}` — globally unique
  // by construction (VF-1) and the same convention persistCapture is given
  // everywhere else, so a file on disk can be matched to its object by eye.
  const fileName = page.storagePath.slice(page.storagePath.lastIndexOf('/') + 1);
  if (!fileName) return null;
  const durable = await persistRemoteObject(signedUrl, fileName);
  if (!durable) return null;
  try {
    await adoptVetDocumentLocalUri(page.id, durable);
  } catch (e) {
    // The bytes are on disk but the row doesn't know: harmless (the next open
    // re-downloads), and not worth failing the open the owner is waiting on.
    console.warn('[vet-files] could not record cached copy:', e);
    return null;
  }
  return durable;
}
