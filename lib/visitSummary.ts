// The phone's half of the visit summary (CUL-3026; spec docs/nyx-visit-summary-requirements.md
// §4.1, §4.2, §4.5, §7.4; the PR-06 build rules on CUL-3025).
//
// THE SUMMARY IS FETCHED, NEVER MIRRORED (§7.4). `summarize-visit` draws it from the stored row
// and the visit as it is now; nothing here writes it to SQLite or AsyncStorage, so an owner
// offline sees the offline state, never an old copy.
//
// THE ONE CLIENT OF `summarize-visit`. `callSummarizeVisit` is the only `functions.invoke` of
// it, and the decoder below is the only reader of its body: a reason code becomes a state the
// screens draw, and anything the decoder does not recognise is a failure, never "no summary"
// (build rule 8: an unknown result is never treated as none).
//
// THE SEND SET IS THE TICK SET. Every row the sheet draws ticked is sent, and nothing else
// (the PM's reaction to round 6: a file that cannot be sent is drawn unticked, with its
// reason). `sendSetOf` builds the request AND the sheet's foot (build rule 2) from one value,
// so the line under the ticks can never name a file the request leaves out.
//
// A QUOTE IS FOUND AGAIN BY ITS WORDS (build rule 1). A stored offset into notes that have
// since been edited points at the wrong words; `findQuoteSpan` searches for the verbatim text
// and treats "not found" as removed (§7.4).
//
// FILE LINES GO THROUGH ONE SEAM (build rule 11). `fileSourceHref` is the only place a file
// pointer becomes a route; a PDF line's route carries its file and its page (CUL-3029, CUL-3072).

import { supabase } from './supabase';
import { getDb } from './db';
import {
  decodePlan,
  decodeResponse,
  type LocalVisitFile,
  type PdfPlan,
  type SendSet,
  type SummaryPointer,
  type SummaryResult,
} from './visitSummaryModel';

export * from './visitSummaryModel';

/**
 * The one call. `read` fetches the stored summary; `summarize` writes one from the send set.
 * A transport error, a non-2xx (whose body supabase-js does not hand back) and an unknown body
 * are all `failed`: the screens say so and offer Try again, never "no summary".
 */
export async function callSummarizeVisit(
  action: 'read' | 'summarize',
  visitId: string,
  send?: SendSet,
): Promise<SummaryResult> {
  try {
    const body = action === 'read'
      ? { action, visit_id: visitId }
      : {
          action,
          visit_id: visitId,
          read: { notes: !!send?.notes, questions: !!send?.questions, document_ids: send?.document_ids ?? [] },
          left_out: {
            notes: !!send?.leftOut?.notes,
            questions: !!send?.leftOut?.questions,
            document_ids: send?.leftOut?.document_ids ?? [],
          },
        };
    const { data, error } = await supabase.functions.invoke('summarize-visit', { body });
    if (error) return { kind: 'failed' };
    return decodeResponse(data);
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * The sheet's plan (CUL-3029, B3): each linked PDF's pictures and pages, or why it cannot be read,
 * by document id, before the tap. The server reads the PDFs; the phone has no PDF reader. Null on
 * any failure: the sheet then holds every PDF back with its reason, never ticks one on a guess.
 */
export async function callSummarizePlan(visitId: string): Promise<Map<string, PdfPlan> | null> {
  try {
    const { data, error } = await supabase.functions.invoke('summarize-visit', { body: { action: 'plan', visit_id: visitId } });
    if (error) return null;
    return decodePlan(data);
  } catch {
    return null;
  }
}

/**
 * The owner's delete (§7.4: hard delete, the owner's right). Through RLS with the caller's own
 * client: migration 129 grants the owner SELECT and DELETE on their pets' rows and nothing else.
 * Keyed on the visit AND its pet, and counted, so a delete that matched nothing is never said
 * to have worked.
 */
export async function deleteVisitSummary(visitId: string, petId: string): Promise<'deleted' | 'failed'> {
  try {
    const { data, error } = await supabase
      .from('vet_visit_summaries')
      .delete()
      .eq('vet_visit_id', visitId)
      .eq('pet_id', petId)
      .select('vet_visit_id');
    if (error) return 'failed';
    // Zero rows is never "deleted" (rls-privacy-reviewer residual): the phone's pet can differ
    // from the server row's while a move waits to sync, and the summary would still be there.
    return Array.isArray(data) && data.length > 0 ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}

function fileKindOf(mimeTypes: readonly string[]): LocalVisitFile['kind'] {
  if (mimeTypes.some((m) => m === 'application/pdf')) return 'pdf';
  if (mimeTypes.every((m) => m === 'image/jpeg' || m === 'image/png')) return 'photo';
  return 'other';
}

/**
 * The visit's linked files, grouped, from the phone's own table. Keyed on the visit AND its pet
 * (build rule 4): a file filed under another pet on the same day is never offered on this sheet.
 */
export async function readVisitFiles(
  visitId: string,
  petId: string,
  titleOf: (d: { title: string | null; kind: string; documentDate: string | null }) => string,
): Promise<LocalVisitFile[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{
    id: string; document_group_id: string; title: string | null; kind: string; document_date: string | null;
    mime_type: string; synced: number; pet_id: string;
  }>(
    `SELECT id, document_group_id, title, kind, document_date, mime_type, synced, pet_id
       FROM vet_documents
      WHERE vet_visit_id = ? AND pet_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, document_group_id ASC, page_index ASC`,
    [visitId, petId],
  );
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.pet_id !== petId) continue;
    const g = groups.get(r.document_group_id) ?? [];
    g.push(r);
    groups.set(r.document_group_id, g);
  }
  return [...groups.entries()].map(([groupId, pages]) => ({
    groupId,
    title: titleOf({ title: pages[0].title, kind: pages[0].kind, documentDate: pages[0].document_date }),
    ids: pages.map((p) => p.id),
    pages: pages.length,
    kind: fileKindOf(pages.map((p) => p.mime_type)),
    uploaded: pages.every((p) => p.synced === 1),
  }));
}

// ── Build rule 11: the one seam for a file line ───────────────────────────────

/** The file group a page id belongs to, on this pet, or null when it is gone from the phone. */
export async function groupOfDocument(documentId: string, petId: string): Promise<string | null> {
  const db = getDb();
  const rows = await db.getAllAsync<{ document_group_id: string }>(
    `SELECT document_group_id FROM vet_documents WHERE id = ? AND pet_id = ? AND deleted_at IS NULL LIMIT 1`,
    [documentId, petId],
  );
  return rows[0]?.document_group_id ?? null;
}

/**
 * Where a file line opens: the file's own page in Vet Files. A line from a PDF carries its page,
 * and the document screen opens the PDF there (D2, CUL-3029).
 *
 * The route names the FILE as well as the entry (CUL-3072). An entry can hold two PDFs, and a
 * page number alone is a page of the entry's first one; `doc` is the pointer's own file, which
 * the document screen finds in the entry before it opens any page.
 */
export function fileSourceHref(pointer: Extract<SummaryPointer, { source: 'file' }>, groupId: string | null): string | null {
  if (!groupId) return null;
  const doc = `doc=${encodeURIComponent(pointer.document_id)}`;
  const page = pointer.page;
  return typeof page === 'number' && Number.isInteger(page) && page >= 1
    ? `/vet-document/${groupId}?${doc}&page=${page}`
    : `/vet-document/${groupId}?${doc}`;
}

