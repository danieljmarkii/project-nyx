// Vet Files — the library read model (B-478 VF-2).
// Spec: docs/nyx-vet-files-requirements.md §4.1 / §4.5 / §9. Design authority:
// docs/culprit-vet-files-mockups.html round 2.1 (A1-r2 / A1z / E1-r2 / L-real).
//
// VF-1 shipped the write contract (lib/vetDocuments.ts) and the mirror; this is
// the read half. The split is the same one lib/foodQueries.ts draws: the SQL and
// every string the list renders live in an I/O-light module so both can be
// exercised in jest — the grouped query against a real node:sqlite built from the
// production DDL, the labels and the date formatting as plain functions.
//
// The one thing to understand before changing anything here: **an untitled,
// kind-less document is the expected steady state, not an error state** (D11).
// Capture asks nothing, so the library is where naming happens — which is why the
// default title is RENDERED and never stored (a stored default is indistinguishable
// from an owner who typed "Document — Jul 26", and the row would lose its Name
// affordance forever).

import { getDb } from './db';
import { onPhoneUri } from './localFile';
import { visitIsForPet } from './vetVisitLink';
import { dayKeyFromIndex, localDayIndex, localDayIndexOf } from './utils';
import {
  VET_DOCUMENT_KINDS,
  VET_DOCUMENT_DEFAULT_KIND,
  type VetDocumentKind,
} from './vetDocuments';

// Owner-facing labels for the §4.5 taxonomy. Two are deliberately NOT the column
// value spelled out: `correspondence` renders as "Email" (the mock's word, and the
// thing owners actually save — a screenshot of a clinic thread), and
// `invoice_estimate` splits into the two words it covers. Everything else is the
// clinical term, because a vet record's type is not a place to be folksy.
export const VET_DOCUMENT_KIND_LABELS: Record<VetDocumentKind, string> = {
  lab_result: 'Lab result',
  vaccination: 'Vaccination',
  visit_summary: 'Visit summary',
  imaging: 'Imaging',
  prescription: 'Prescription',
  referral: 'Referral',
  invoice_estimate: 'Invoice or estimate',
  insurance: 'Insurance',
  correspondence: 'Email',
  other: 'Other',
};

// The library read (§4.1): one entry per DOCUMENT, newest first, soft-deleted rows
// hidden.
//
// A document is a GROUP of rows (§4.4 — an email thread is N screenshots that are
// one document), so the list groups by document_group_id and renders the cover
// page. `MIN(page_index)` is doing real work, not decoration: it makes SQLite's
// single-min/max bare-column rule tie every projected bare column (id, kind, title,
// storage_path, mime_type…) to the SAME row — the cover. Without it the engine may
// take each bare column from an arbitrary member row, and a four-page thread could
// render page 3's thumbnail beside page 1's title. LIBRARY_FOODS_QUERY leans on the
// identical rule for its photo dedup.
//
// Ordering keys off document_date — the date ON the paper, which is the one an
// owner scans for — and falls back to the capture date when the document carries
// none. SUBSTR over SQLite's DATE() deliberately: created_at arrives in three
// shapes here (SQLite's `datetime('now')` space-separated form, and the server's
// `…T…Z` / `…+00:00` ISO forms), and a plain prefix cut is correct for all three
// without depending on which of them SQLite's date parser accepts.
export const LIBRARY_VET_DOCUMENTS_QUERY =
  `SELECT document_group_id AS group_id,
          COUNT(*)          AS page_count,
          MIN(page_index)   AS cover_page_index,
          id, kind, title, document_date, vet_visit_id, source_filename,
          local_uri, storage_path, mime_type, created_at
   FROM vet_documents
   WHERE pet_id = ? AND deleted_at IS NULL
   GROUP BY document_group_id
   ORDER BY COALESCE(document_date, SUBSTR(created_at, 1, 10)) DESC, created_at DESC`;

// The projected cover row, straight off SQLite (every column TEXT/INTEGER).
export interface VetDocumentGroupRow {
  group_id: string;
  page_count: number;
  cover_page_index: number;
  id: string;
  kind: string;
  title: string | null;
  document_date: string | null;
  vet_visit_id: string | null;
  source_filename: string | null;
  local_uri: string;
  storage_path: string;
  mime_type: string;
  created_at: string;
}

// What a list row actually renders (L-real).
export interface VetLibraryRow {
  /** The COVER row's id. Page edits address the group, not this. */
  id: string;
  groupId: string;
  kind: VetDocumentKind;
  /** null ⇒ render the dashed "Add type" chip instead of a kind chip. */
  kindLabel: string | null;
  /** Owner's title, or the rendered default. Never empty. */
  title: string;
  /** Drives the quieter title weight AND the one-tap Name pill (D11). */
  untitled: boolean;
  /**
   * B-546 — the filename this document arrived with, rendered as a secondary
   * meta line, or null when there is nothing to show.
   *
   * Null on a NAMED row even when a filename is stored, and that is the rule
   * rather than an omission: the whole problem this solves is that two untitled
   * PDF rows are indistinguishable. Once the owner has typed a name, the name IS
   * the identity, and "Scan_20260714_0001.pdf" underneath it is noise on a
   * surface whose job is one calm list. The stored value is not lost — the
   * detail screen shows it either way (see VetDocumentDetail.sourceFilename).
   */
  fileLabel: string | null;
  dateLabel: string;
  pageCount: number;
  /** "3 pages", or null for a single-page document. */
  pageLabel: string | null;
  isPdf: boolean;
  storagePath: string;
  /** '' for a hydrated row whose bytes live only in Storage (VF-1 convention). */
  localUri: string;
  /** The visit this document is filed under, or null (the vet page groups by it, CV-09.2). */
  vetVisitId: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Jul 26" this year, "Dec 19, 2025" otherwise — the mock's two forms. The year is
// dropped only when it is unambiguous, because a vaccination certificate's whole
// value is knowing whether it is current.
//
// Hand-parsed on purpose. `new Date('2026-07-26')` is parsed as UTC midnight by
// spec, so in any negative-offset timezone `toLocaleDateString` renders it as the
// 25th — the document would be filed under the wrong day for every owner west of
// Greenwich. document_date is a calendar date with no time and no zone; treating
// its three numbers as local is the only reading that can't drift.
export function formatVetDocumentDate(dateOrTimestamp: string, now: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOrTimestamp ?? '');
  if (!m) return '';
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11) return '';
  const stem = `${MONTHS[monthIdx]} ${day}`;
  return year === now.getFullYear() ? stem : `${stem}, ${year}`;
}

// `formatVetDocumentDate` hand-parses the leading 'YYYY-MM-DD' LEXICALLY. That is
// right — deliberately so — for the calendar-date columns it was written for
// (`document_date`, `visited_at`): a `DATE` carries no time and no zone, and
// `new Date('2026-07-26')` would file the document a day early for every owner
// west of Greenwich.
//
// It is wrong for an INSTANT. Read lexically, a `TIMESTAMPTZ` yields the UTC
// calendar day, so anything filed late evening west of UTC — or early morning
// east of it — renders a date the owner's own phone disagrees with. So an
// instant is indexed to a local day and the formatter is handed the calendar-day
// key it expects, rather than the formatter being loosened: B-421 fixes the day
// boundary at LOCAL midnight, and this is the half that honours it.
//
// Two callers, both reaching the formatter with an instant (CUL-127, CUL-959):
//   • `buildDeletedVetDocumentRow`, where the stem sits beside
//     `restoreCountdownLabel` — which counts LOCAL days, so an unadapted read
//     makes the two halves of one string disagree;
//   • the `document_date ?? created_at` fallback arm on the three library /
//     detail / capture labels. Only the FALLBACK is wrapped, so the two arms
//     read as the different kinds of value they are — but that placement is
//     INTENT, not correctness, and the honest version says so: on a well-formed
//     'YYYY-MM-DD' this helper is the IDENTITY (`localDayIndexOf`'s lexical
//     branch and `dayKeyFromIndex`'s UTC inverse round-trip exactly), so
//     wrapping the whole expression would behave the same. Measured rather than
//     assumed — a mutant that wrapped both arms left every test green.
//
// Composed from the existing pair rather than re-spelled — `dayKeyFromIndex` is
// the one guarded inverse of `localDayIndexOf` (lib/utils.ts) and must stay a
// UTC read.
export function localDayStemOf(instantIso: string): string {
  const index = localDayIndexOf(asUtcInstant(instantIso));
  return index == null ? '' : dayKeyFromIndex(index);
}

// Both callers hand this a timestamp column out of our own database, and our own
// database has TWO spellings for one instant. The server returns
// '2026-07-20T08:00:00+00:00'; the local table's own default is SQLite's
// `datetime('now')` (lib/localSchema.ts) — '2026-07-20 08:00:00', UTC, with
// nothing that SAYS so. `Date.parse` reads that second form as LOCAL time, so at
// UTC+14 a row filed 08:00 UTC indexes to the previous day and the label lands
// one day early — the exact bug this helper exists to prevent, arriving through
// the parse instead of the format.
//
// So a zone-less stamp is spelled back into the instant it already is. Anything
// carrying a zone (`Z`, `+00:00`, an offset) is left alone: it already says what
// it means, and rewriting it would be the guess.
function asUtcInstant(value: string): string {
  const zoneless = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)$/.exec(value);
  return zoneless ? `${zoneless[1]}T${zoneless[2]}Z` : value;
}

// The rendered default (never stored — see the header note).
export function defaultVetDocumentTitle(dateLabel: string): string {
  return dateLabel ? `Document — ${dateLabel}` : 'Document';
}

function asKind(raw: string): VetDocumentKind {
  return (VET_DOCUMENT_KINDS as readonly string[]).includes(raw)
    ? (raw as VetDocumentKind)
    : VET_DOCUMENT_DEFAULT_KIND;
}

export function buildVetLibraryRow(row: VetDocumentGroupRow, now: Date = new Date()): VetLibraryRow {
  const kind = asKind(row.kind);
  const dateLabel = formatVetDocumentDate(row.document_date ?? localDayStemOf(row.created_at), now);
  // A title of '' or '   ' counts as untitled: an owner who opens the Name sheet
  // and clears the field is asking for the default back, not for a blank row.
  const owned = row.title?.trim() ? row.title.trim() : null;
  const pageCount = Math.max(1, row.page_count ?? 1);
  return {
    id: row.id,
    groupId: row.group_id,
    kind,
    // `other` is the capture default, i.e. "nobody has said what this is" — so it
    // renders as the dashed invitation, never as a chip reading "Other". A real
    // taxonomy value is a fact about the document; the default is an absence.
    kindLabel: kind === VET_DOCUMENT_DEFAULT_KIND ? null : VET_DOCUMENT_KIND_LABELS[kind],
    title: owned ?? defaultVetDocumentTitle(dateLabel),
    untitled: owned == null,
    // See the field's note: shown only while the row is untitled, which is the
    // state it exists to disambiguate.
    fileLabel: owned == null ? (row.source_filename?.trim() || null) : null,
    dateLabel,
    pageCount,
    pageLabel: pageCount > 1 ? `${pageCount} pages` : null,
    isPdf: row.mime_type === 'application/pdf',
    storagePath: row.storage_path,
    localUri: row.local_uri ?? '',
    vetVisitId: row.vet_visit_id ?? null,
  };
}

// The kind lens (§4.1, `docs/nyx-filter-ux-requirements.md`): a growable 10-value
// set behind a ScopeMenu pill.
//
// Only kinds PRESENT in this library are offered. Listing all ten would put nine
// dead options in front of a week-one owner — pick one, get an empty list, learn
// nothing. Offering only what's there means selecting any option always yields
// rows, so the filtered-empty state is unreachable by construction rather than
// designed around. Order follows §4.5's continuity-of-care ranking (labs first),
// never alphabetical.
export interface VetKindOption {
  key: string | null;
  label: string;
}

export function buildKindFilterOptions(rows: VetLibraryRow[]): VetKindOption[] {
  const present = new Set(rows.map((r) => r.kind));
  const options: VetKindOption[] = [{ key: null, label: 'All types' }];
  for (const kind of VET_DOCUMENT_KINDS) {
    if (present.has(kind)) options.push({ key: kind, label: VET_DOCUMENT_KIND_LABELS[kind] });
  }
  return options;
}

// Keep a selection only while it still names something. Deleting the last lab
// result would otherwise strand the owner on a filter whose option no longer
// exists — the one way a filtered-empty state could still happen.
export function reconcileKindFilter(selected: string | null, options: VetKindOption[]): string | null {
  if (selected == null) return null;
  return options.some((o) => o.key === selected) ? selected : null;
}

export function filterByKind(rows: VetLibraryRow[], kind: string | null): VetLibraryRow[] {
  return kind == null ? rows : rows.filter((r) => r.kind === kind);
}

// The kind lens earns its place only once the library spans ≥2 types (B-712, the
// PM-ratified trigger). A lens that can only offer "All types" is machinery over a
// set it cannot change — the filter-UX rule is that a lens earns its place when
// filtering would change the result, and at one type it never does. Rendering it
// over a single-type library is what made the one-document screen read as
// scaffolding. Semantic, not a document count: five labs still show no lens.
export function shouldShowKindLens(rows: VetLibraryRow[]): boolean {
  return new Set(rows.map((r) => r.kind)).size >= 2;
}

// The "young library" note (B-712). A library holding one or two documents is not
// empty — that is VetFilesEmptyState, a different screen — but on a full phone it
// reads as a void beneath a single row. This is the designed state between one and
// many that nothing else covered (Principle 5 extended to the near-empty): the
// screen earns a quiet, forward-looking line naming what else belongs here. Bounded
// low so it retires the moment the list can stand on its own.
export const VET_FILES_LOWCOUNT_MAX = 2;
export function isYoungLibrary(rows: VetLibraryRow[]): boolean {
  return rows.length > 0 && rows.length <= VET_FILES_LOWCOUNT_MAX;
}

// ── The profile card (A1-r2 / A1z) ───────────────────────────────────────────

// What the card previews of the library: the single most-recent document, not a
// strip of cover thumbnails (B-712). The strip was tuned for three tiles and a
// "+3", so at one document — every new owner's day one — it stranded a lone tile in
// a wide gutter and read as a failed load. A preview of the actual latest filing
// carries information at n=1 and scales the same way at N.
export interface VetFilesCardPreview {
  groupId: string;
  /** The owner's title, or the rendered "Document — {date}" default. */
  title: string;
  /** Drives the quieter title weight — the newest doc is often unnamed (D11). */
  untitled: boolean;
  /** null ⇒ no kind chip (the capture default is an absence, not "Other"). */
  kindLabel: string | null;
  dateLabel: string;
  /** "3 pages", or null for a single-page document. */
  pageLabel: string | null;
  isPdf: boolean;
  storagePath: string;
  /** '' for a hydrated row whose bytes live only in Storage. */
  localUri: string;
}

export interface VetFilesCardModel {
  blurb: string;
  actionLabel: string;
  documentCount: number;
  /** The most-recent document, previewed in the card; null in the zero state. */
  preview: VetFilesCardPreview | null;
  /** "+4 more" when the library holds more than the one previewed; else null. */
  moreLabel: string | null;
  countLabel: string | null;
}

// Signed-URL lifetime for a vet document (§5.1, §6.2: short-lived, request-time,
// never persisted).
//
// Deliberately far shorter than the Foods tab's 24h. That tab caches its URLs for a
// whole browse session over a food photo; these are clinical records — bloodwork
// with a clinic's letterhead, a discharge sheet naming the owner's address — and a
// signed URL is a bearer token in a string. Fifteen minutes outlives any single
// pass through the library and re-signs on the next focus, so nothing long-lived
// leaks into a log, a screenshot, or a crash report. Nothing here writes a signed
// URL to disk.
export const VET_DOCUMENT_SIGNED_URL_TTL_SEC = 60 * 15;

// Re-sign this long before a URL actually expires, so a signature can't die between
// the check and the render (or mid-scroll on a slow list).
const SIGNED_URL_REFRESH_MARGIN_MS = 60 * 1000;

// Should this path be (re-)signed?
//
// The screens cache signed URLs in a ref for the life of a mount and skip any path
// already in it. That was written as "re-signed on every focus" — but nothing ever
// evicted the ref, so a screen left mounted and blurred past the TTL came back with
// dead tokens and rested every tile on its glyph until remount. It fails CLOSED, so
// this is availability rather than exposure; the reason it matters is that the short
// TTL's entire mitigation, as written in the comment above, is that focus re-signs.
//
// Pure and exported so the expiry rule is unit-testable, rather than living twice as
// an inline predicate in two screens (B-478 VF-6, found by rls-privacy-reviewer).
export function isSignatureStale(
  urls: Map<string, string>,
  mintedAt: Map<string, number>,
  path: string,
  now: number = Date.now(),
): boolean {
  if (!urls.has(path)) return true;
  const at = mintedAt.get(path);
  // A URL we hold but cannot date is treated as stale — the safe direction is a
  // redundant re-sign, never a render against a token we can't vouch for.
  if (at == null) return true;
  return now - at >= VET_DOCUMENT_SIGNED_URL_TTL_SEC * 1000 - SIGNED_URL_REFRESH_MARGIN_MS;
}

export function buildVetFilesCardModel(
  petName: string,
  rows: VetLibraryRow[],
): VetFilesCardModel {
  const documentCount = rows.length;
  if (documentCount === 0) {
    return {
      // A1z. Names the camera roll because that is where the documents already
      // are — the invitation is "move what you have", not "start a filing habit".
      blurb: `One place for ${petName}’s records, results and clinic emails — starting with whatever’s in your camera roll.`,
      actionLabel: 'Add the first one',
      documentCount: 0,
      preview: null,
      moreLabel: null,
      countLabel: null,
    };
  }
  // The library is newest-first, so rows[0] is the latest filing — the one the card
  // previews. The rest become a count, not more thumbnails (B-712).
  const latest = rows[0];
  const remaining = documentCount - 1;
  return {
    // A1-r2. The second sentence is the D14 honesty line, and it is load-bearing:
    // this card sits directly beneath the Vet report card, and both persona reviews
    // assumed a saved document rode along with the report. Silence between two
    // adjacent cards reads as inclusion. Worded as fact, not apology — and it stops
    // being true the day B-480 ships, at which point this string changes with it.
    blurb: 'Records, results and clinic emails you’ve saved. Not included in the vet report — shared one at a time.',
    actionLabel: 'Open Vet Files',
    documentCount,
    preview: {
      groupId: latest.groupId,
      title: latest.title,
      untitled: latest.untitled,
      kindLabel: latest.kindLabel,
      dateLabel: latest.dateLabel,
      pageLabel: latest.pageLabel,
      isPdf: latest.isPdf,
      storagePath: latest.storagePath,
      localUri: latest.localUri,
    },
    moreLabel: remaining > 0 ? `+${remaining} more` : null,
    countLabel: `${documentCount} ${documentCount === 1 ? 'document' : 'documents'}`,
  };
}

// ── Local I/O ────────────────────────────────────────────────────────────────

export async function readVetLibrary(petId: string, now: Date = new Date()): Promise<VetLibraryRow[]> {
  const db = getDb();
  const rows = await db.getAllAsync<VetDocumentGroupRow>(LIBRARY_VET_DOCUMENTS_QUERY, [petId]);
  return rows.map((r) => buildVetLibraryRow({ ...r, local_uri: onPhoneUri(r.local_uri) }, now));
}

export async function readRecentlyDeletedVetDocuments(
  petId: string,
  now: Date = new Date(),
): Promise<DeletedVetDocumentRow[]> {
  const db = getDb();
  const rows = await db.getAllAsync<VetDocumentGroupRow & { deleted_at: string | null }>(
    RECENTLY_DELETED_VET_DOCUMENTS_QUERY,
    [petId, restoreWindowStart(now)],
  );
  return rows.map((r) => buildDeletedVetDocumentRow({ ...r, local_uri: onPhoneUri(r.local_uri) }, now));
}

// Every editable field is a per-ROW column but a per-DOCUMENT fact, so every write
// addresses the whole group. Renaming only the cover would leave page 2 of a
// discharge sheet carrying a different title than page 1 — invisible in the library
// (which renders the cover) and confusing the moment the detail view swipes.
//
// Every touched row goes back to synced = 0 with a fresh updated_at, which is what
// carries the edit to the owner's other devices under last-write-wins. An UPDATE
// that forgot either would look correct on this phone forever and never leave it.
//
// ⚠ THE COLUMN LIST IS CLOSED, AND `storage_path` IS DELIBERATELY NOT IN IT.
// Migration 045 makes storage_path immutable server-side: relocating a document is
// a new row plus a new object, never an UPDATE. A local UPDATE would therefore
// succeed on this phone and be rejected forever on push, wedging the row at
// synced = 0. `pet_id` is absent for the same class of reason — D13 files a COPY.
type EditableVetDocumentColumn = 'title' | 'kind' | 'notes' | 'document_date' | 'vet_visit_id';

async function updateVetDocumentGroup(
  groupId: string,
  column: EditableVetDocumentColumn,
  value: string | null,
): Promise<void> {
  const db = getDb();
  await db.runAsync(
    `UPDATE vet_documents
     SET ${column} = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
     WHERE document_group_id = ? AND deleted_at IS NULL`,
    [value, new Date().toISOString(), groupId],
  );
}

// Empty / whitespace-only input clears the title back to NULL rather than storing
// a blank — which restores the rendered default and the Name affordance with it.
export async function renameVetDocument(groupId: string, title: string): Promise<void> {
  const trimmed = title.trim();
  await updateVetDocumentGroup(groupId, 'title', trimmed.length > 0 ? trimmed : null);
}

export async function setVetDocumentKind(groupId: string, kind: VetDocumentKind): Promise<void> {
  await updateVetDocumentGroup(groupId, 'kind', kind);
}

// Same clear-to-NULL rule as the title: an emptied notes field is "no note", not a
// stored blank, so the row goes back to rendering its "Add a note" placeholder.
export async function setVetDocumentNotes(groupId: string, notes: string): Promise<void> {
  const trimmed = notes.trim();
  await updateVetDocumentGroup(groupId, 'notes', trimmed.length > 0 ? trimmed : null);
}

// `date` is a calendar day 'YYYY-MM-DD' — the date ON the paper (§5.1), which is
// not the capture instant and carries no time and no zone.
export async function setVetDocumentDate(groupId: string, date: string): Promise<void> {
  await updateVetDocumentGroup(groupId, 'document_date', date);
}

// D7 — THE REPORT-WINDOW PROTECTION RULE, AND THE ONE FUNCTION THAT IMPLEMENTS IT.
//
// Linking writes exactly one column on the DOCUMENT and touches `vet_visits` in no
// way at all: no INSERT, no UPDATE, no re-dating. That is not an implementation
// detail — the vet report's scope cascade keys rung 1 off `vet_visits.visited_at`,
// so a link that minted or moved a visit would silently move the window of every
// report the owner generates afterwards. A document may point at a visit; it may
// never create one, and it may never change when one happened.
//
// The invariant is regression-tested against a real database (see
// vetDocumentDetail.test.ts), not asserted here — a comment cannot fail a build.
//
// `visitId = null` unlinks, which is why the parameter is nullable rather than the
// caller writing a second function that could drift from this one.
export async function linkVetDocumentVisit(
  groupId: string,
  visitId: string | null,
): Promise<void> {
  await updateVetDocumentGroup(groupId, 'vet_visit_id', visitId);
}

// The visit page's *Take off this visit* and its *Undo* (Correct the visit, CUL-2821,
// CV-05.4). Both keep D7 exactly as `linkVetDocumentVisit` does: one column on the
// DOCUMENT, and `vet_visits` is read, never written.
//
// They exist beside the unconditional writer because the page acts on what it READ. Vet
// Files' own picker sets the link the owner is looking at; the page's sheet may be stale
// (the document refiled from Vet Files, or on another phone, meanwhile), and an
// unconditional NULL would then un-file it from a visit the sheet never showed. So each
// is a compare-and-set, and each says whether it wrote.

/** Un-file a document from `visitId`, only while it is still filed there. */
export async function takeVetDocumentOffVisit(groupId: string, visitId: string): Promise<boolean> {
  const res = await getDb().runAsync(
    `UPDATE vet_documents
     SET vet_visit_id = NULL, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
     WHERE document_group_id = ? AND deleted_at IS NULL AND vet_visit_id = ?`,
    [new Date().toISOString(), groupId, visitId],
  );
  return res.changes > 0;
}

/**
 * The *Undo*: file it back under `visitId`, only while EVERY live page is still unfiled
 * and the visit is still live and the same pet's. A document refiled since (any page of
 * it), or a visit deleted since, is left as it is.
 *
 * One transaction, so the visit cannot be deleted between the check and the write, and
 * all-or-nothing over the group, so an Undo can never leave a document's pages filed
 * under two visits.
 */
export async function refileVetDocumentUnderVisit(groupId: string, visitId: string): Promise<boolean> {
  const db = getDb();
  let wrote = false;
  await db.withTransactionAsync(async () => {
    const pages = await db.getAllAsync<{ pet_id: string; vet_visit_id: string | null }>(
      `SELECT pet_id, vet_visit_id FROM vet_documents WHERE document_group_id = ? AND deleted_at IS NULL`,
      [groupId],
    );
    if (pages.length === 0 || pages.some((p) => p.vet_visit_id !== null)) return;
    // The visit is asked through the one same-pet check (`lib/vetVisitLink.ts`), so this
    // module still reads no visit of its own (guards/visitReaders.test.ts).
    if (!(await visitIsForPet(visitId, pages[0].pet_id))) return;
    const res = await db.runAsync(
      `UPDATE vet_documents
       SET vet_visit_id = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
       WHERE document_group_id = ? AND deleted_at IS NULL AND vet_visit_id IS NULL`,
      [visitId, new Date().toISOString(), groupId],
    );
    wrote = res.changes > 0;
  });
  return wrote;
}

// ── Soft delete and the 30-day recovery window (§8 AC 5) ─────────────────────

// How long a deleted document stays recoverable. Named here because THREE things
// have to agree on it and two of them are owner-facing promises: the ⋯ menu's
// "Kept for 30 days", the Recently deleted list's countdown, and the query below.
//
// The eventual purge of the storage OBJECT is deliberately NOT implemented here —
// it joins the B-249 orphan/retention decision (§11) rather than forking a second
// retention rule. Until then a document past the window stops being offered for
// restore, which is the half this surface can honestly own.
export const VET_DOCUMENT_RECOVERY_DAYS = 30;

// Soft delete, house rule — and here it is also the only delete that EXISTS: the
// `vet_documents` grants are SELECT/INSERT/UPDATE, so a hard DELETE affects zero
// rows server-side (verified live in VF-1). Setting deleted_at is not a softer
// alternative to removing the row; it is the mechanism.
//
// synced = 0 + a fresh updated_at is what carries the delete to the owner's other
// devices at all. An insert-only contract could never propagate one.
export async function softDeleteVetDocument(groupId: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE vet_documents
     SET deleted_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
     WHERE document_group_id = ? AND deleted_at IS NULL`,
    [now, now, groupId],
  );
}

// Undo. Guarded on `deleted_at IS NOT NULL` so a double-tap on Restore cannot
// re-stamp updated_at on a live document and pointlessly re-queue its whole group.
export async function restoreVetDocument(groupId: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE vet_documents
     SET deleted_at = NULL, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
     WHERE document_group_id = ? AND deleted_at IS NOT NULL`,
    [now, groupId],
  );
}

// The Recently deleted read: the mirror of LIBRARY_VET_DOCUMENTS_QUERY, keeping
// what that one hides. `MIN(page_index)` does the identical cover-row job (see that
// query's note) — a restored 4-page thread must come back looking like itself.
//
// The window is bounded IN SQL against a bound parameter rather than filtered in
// JS: a document past 30 days must stop being offered the moment it ages out, and
// a list that renders it and then fails to restore it is the cruellest possible
// version of this surface.
export const RECENTLY_DELETED_VET_DOCUMENTS_QUERY =
  `SELECT document_group_id AS group_id,
          COUNT(*)          AS page_count,
          MIN(page_index)   AS cover_page_index,
          id, kind, title, document_date, vet_visit_id, source_filename,
          local_uri, storage_path, mime_type, created_at,
          MAX(deleted_at)   AS deleted_at
   FROM vet_documents
   WHERE pet_id = ? AND deleted_at IS NOT NULL AND deleted_at >= ?
   GROUP BY document_group_id
   ORDER BY MAX(deleted_at) DESC`;

export interface DeletedVetDocumentRow extends VetLibraryRow {
  /** "Deleted Jul 26 · 28 days left" — the window, stated where the undo is. */
  deletedLabel: string;
}

// Days left, counted in CALENDAR days rather than in elapsed hours.
//
// That choice is the whole design of this number. A document deleted an hour ago
// reads "30 days left", which is exactly what the ⋯ menu just promised — an
// elapsed-hours floor would say 29 and read as an off-by-one to anyone who saw both
// strings. It is also how people already read a "30 days" window: in days on a
// calendar, not in hours since an instant.
//
// Returns 0 on the final day and past it. The label says "Last day to restore"
// rather than the meaningless "0 days left" — the row is still restorable when it
// renders, because the query decides that, and a countdown that reads zero next to
// a working Restore button is a bug the owner has to interpret.
export function daysLeftToRestore(deletedAtIso: string, now: Date = new Date()): number {
  const deletedDay = localDayIndexOf(deletedAtIso ?? '');
  if (deletedDay == null) return 0;
  const elapsed = localDayIndex(now.getTime()) - deletedDay;
  return Math.max(0, VET_DOCUMENT_RECOVERY_DAYS - elapsed);
}

export function restoreCountdownLabel(deletedAtIso: string, now: Date = new Date()): string {
  const left = daysLeftToRestore(deletedAtIso, now);
  if (left === 0) return 'Last day to restore';
  return left === 1 ? '1 day left' : `${left} days left`;
}

export function buildDeletedVetDocumentRow(
  row: VetDocumentGroupRow & { deleted_at: string | null },
  now: Date = new Date(),
): DeletedVetDocumentRow {
  const base = buildVetLibraryRow(row, now);
  const deletedAt = row.deleted_at ?? '';
  const when = formatVetDocumentDate(localDayStemOf(deletedAt), now);
  return {
    ...base,
    deletedLabel: [
      when ? `Deleted ${when}` : 'Deleted',
      restoreCountdownLabel(deletedAt, now),
    ].join(' · '),
  };
}

// The ISO cutoff a row must have been deleted at-or-after to still be restorable.
export function restoreWindowStart(now: Date = new Date()): string {
  return new Date(now.getTime() - VET_DOCUMENT_RECOVERY_DAYS * 86_400_000).toISOString();
}
