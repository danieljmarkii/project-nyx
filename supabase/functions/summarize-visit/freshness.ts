// Whether a stored summary still matches its visit (CUL-3027; spec §4.3, §7.4). Pure: the
// read action hands it the stored row and the visit as it is now, and acts on the answer.
//
// TWO VERDICTS, NEVER MIXED UP.
//   gone   A notes or question line's quote or label is no longer in the words it came
//          from. Other people's words the owner took out are never kept in a stored quote
//          (§4.3), so the row is deleted, not marked. 129's trigger deletes it on the edit
//          itself; this is the server's own half, asking exactly what
//          visit_summary_quotes_found asks (strpos in the notes; strpos in any question's
//          text or noted answer, from every home, undeduplicated), so a row the trigger
//          missed (a race the trigger lost, a write path it never saw) is still never drawn.
//   stale  Something it read changed, or something was linked since. The summary stays
//          readable and the card says what changed in one line. In order: a file linked
//          since (named by its title); the notes changed; the questions or the booking
//          holding them changed. A file the owner left out never makes it stale, and a page
//          added to a file left out is still that file, left out. A file linked but not
//          offered when it was written (still uploading, past a limit: manifest status `new`)
//          is not the owner's choice, so it counts as linked since. One this function could
//          not read at all (`refused`, a PDF until PR-08b) counts only once it can be read; one
//          it opened and refused (a locked PDF, `kind: 'pdf'`) never counts.
//
// THE SERVER DECIDES (§4.3). The phone draws `stale` as sent and never works it out itself.

import type { FileRow } from './sources.ts'
import type { StoredLine } from './validate.ts'

export type Stale = { kind: 'file'; title: string } | { kind: 'notes' } | { kind: 'questions' }

/** What the last summary read and left out, by page id, so the Update sheet reopens with
 *  the owner's own ticks (§4.3). Ids only: the phone already holds every one of them. */
export interface Previous {
  /** 'none' when there was nothing to read then: notes added since are new, never "left out". */
  notes: SourceStanding
  questions: SourceStanding
  read: string[]
  left_out: string[]
}

export type SourceStanding = 'read' | 'left_out' | 'none'

export interface Manifest {
  notes?: { status?: unknown; hash?: unknown }
  questions?: { status?: unknown; hash?: unknown }
  appointment?: { id?: unknown }
  files?: { id?: unknown; status?: unknown; hash?: unknown; kind?: unknown }[]
}

function words(line: StoredLine): string[] {
  return [line.quote, line.label].filter((w): w is string => typeof w === 'string')
}

/** True when any notes or question line's quote or label is no longer where it came from. */
export function quotesGone(
  lines: readonly StoredLine[],
  now: { notes: string | null; questionFields: readonly string[] },
): boolean {
  const notes = now.notes ?? ''
  for (const l of lines) {
    if (l.source === 'notes' && words(l).some((w) => !notes.includes(w))) return true
    if (l.source === 'question' && words(l).some((w) => !now.questionFields.some((f) => f.includes(w)))) return true
  }
  return false
}

function fileIds(m: Manifest, status: 'read' | 'left_out' | 'refused'): string[] {
  return (Array.isArray(m.files) ? m.files : [])
    .filter((f) => f && f.status === status && typeof f.id === 'string')
    .map((f) => f.id as string)
}

function standing(part: { status?: unknown; hash?: unknown } | undefined, emptyHash: string): SourceStanding {
  if (part?.status === 'read') return 'read'
  // Only the owner's own untick is left out; empty then, or not offered (`new`), is none.
  return part?.status === 'left_out' && part.hash !== emptyHash ? 'left_out' : 'none'
}

/** `empty` is the hash of empty notes and of no questions, exactly as the write hashes them.
 *  `linkedIds` are the pages linked to this visit and pet now: an id echoed back is always one
 *  of them, never a page since unlinked or moved (rls-privacy-reviewer pass 1, residual 3). */
export function previousOf(m: Manifest, empty: { notes: string; questions: string }, linkedIds: readonly string[]): Previous {
  const linked = new Set(linkedIds)
  return {
    notes: standing(m.notes, empty.notes),
    questions: standing(m.questions, empty.questions),
    read: fileIds(m, 'read').filter((id) => linked.has(id)),
    left_out: fileIds(m, 'left_out').filter((id) => linked.has(id)),
  }
}

/**
 * The one line the card draws, or null when nothing changed. `hashes` are the visit's notes
 * and questions hashed now, exactly as the write hashed them. A manifest missing a hash reads
 * as changed: the loud answer, since the owner can always update.
 */
export function judgeStale(
  m: Manifest,
  now: { appointmentId: string | null; linked: readonly FileRow[]; hashes: { notes: string; questions: string } },
  titleOf: (d: FileRow) => string,
  sendable: (d: FileRow) => boolean,
): Stale | null {
  const read = new Set(fileIds(m, 'read'))
  const leftOut = new Set(fileIds(m, 'left_out'))
  // A page that could not be read when it was written stays unremarkable until it can be.
  // One this function opened and refused itself (a locked or broken PDF: `kind` set, PR-08b)
  // stays unremarkable: it still cannot be read, and the sheet still holds it back.
  for (const f of Array.isArray(m.files) ? m.files : []) {
    if (!f || f.status !== 'refused' || typeof f.id !== 'string') continue
    const d = now.linked.find((p) => p.id === f.id)
    if (d && (f.kind === 'pdf' || !sendable(d))) leftOut.add(f.id)
  }
  const groups = new Map<string, FileRow[]>()
  for (const d of now.linked) groups.set(d.document_group_id, [...(groups.get(d.document_group_id) ?? []), d])
  for (const pages of groups.values()) {
    const known = pages.filter((p) => read.has(p.id) || leftOut.has(p.id))
    const added = pages.some((p) => !read.has(p.id) && !leftOut.has(p.id))
    if (!added) continue
    // A whole new file, or a page added to a file that was read. A page added to a file the
    // owner left out is that file, still left out.
    if (known.length === 0 || known.some((p) => read.has(p.id))) return { kind: 'file', title: titleOf(pages[0]) }
  }
  if (m.notes?.hash !== now.hashes.notes) return { kind: 'notes' }
  const was = typeof m.appointment?.id === 'string' ? m.appointment.id : null
  if (m.questions?.hash !== now.hashes.questions || was !== now.appointmentId) return { kind: 'questions' }
  return null
}
