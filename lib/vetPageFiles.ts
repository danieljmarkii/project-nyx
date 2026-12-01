import type { VetLibraryRow } from './vetDocumentLibrary';
import { formatVisitDate, type VisitListRow } from './vetVisits';

// The vet page's Files section (Correct the visit row 09, CV-09.2; round 6 §B2): the pet's
// documents grouped by the visit they came from, then the ones from no visit.
//
// A grouping over rows the page already read, never a second store: a document's visit is
// its own `vet_visit_id`, set from the document or from the visit (Vet Files D7), and this
// only reads it.

export interface VetPageFileGroup {
  /** The visit the group's documents are filed under, or null for the unfiled group. */
  visitId: string | null;
  /** 'Jul 16 · Ear infection', or 'Not from a visit'. */
  title: string;
  /** The documents' names when there are one or two, otherwise how many. */
  detail: string;
  count: number;
}

export const UNFILED_GROUP_TITLE = 'Not from a visit';

/** Past this many documents a group says how many it holds instead of naming each. */
const NAMED_UP_TO = 2;

function detailOf(docs: VetLibraryRow[]): string {
  if (docs.length <= NAMED_UP_TO) return docs.map((d) => d.title).join(' · ');
  return `${docs.length} documents`;
}

/**
 * Visit groups in the visits' own order (newest first), then one unfiled group.
 *
 * A document filed under a visit that is NOT in `visits` (a visit deleted on another phone
 * before this one unties it, row 10) joins the unfiled group: it is listed, never dropped,
 * so every group's `count` sums to `documents.length`.
 */
export function groupFilesForVetPage(
  documents: ReadonlyArray<VetLibraryRow>,
  visits: ReadonlyArray<VisitListRow>,
  now: Date = new Date(),
): VetPageFileGroup[] {
  const byVisit = new Map<string, VetLibraryRow[]>();
  const live = new Set(visits.map((v) => v.id));
  const unfiled: VetLibraryRow[] = [];
  for (const doc of documents) {
    if (doc.vetVisitId && live.has(doc.vetVisitId)) {
      const held = byVisit.get(doc.vetVisitId);
      if (held) held.push(doc);
      else byVisit.set(doc.vetVisitId, [doc]);
    } else {
      unfiled.push(doc);
    }
  }
  const groups: VetPageFileGroup[] = [];
  for (const visit of visits) {
    const docs = byVisit.get(visit.id);
    if (!docs) continue;
    // A visit with no reason typed is already titled by its date ("Visit on Jul 16"), so
    // the date is not said twice.
    const date = formatVisitDate(visit.visitedAt, now);
    const name = visit.contactTitle ?? visit.title;
    groups.push({
      visitId: visit.id,
      title: date && !name.includes(date) ? `${date} · ${name}` : name,
      detail: detailOf(docs),
      count: docs.length,
    });
  }
  if (unfiled.length > 0) {
    groups.push({ visitId: null, title: UNFILED_GROUP_TITLE, detail: detailOf(unfiled), count: unfiled.length });
  }
  return groups;
}
