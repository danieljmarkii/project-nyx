// Supabase Edge Functions shared module: which courses may act as a medication CONFOUNDER,
// once a course can come from a visit summary (Visit summary PR-15, CUL-3036; PM ruling
// "S4 split", CUL-3054, 2026-12-08; spec docs/nyx-visit-summary-requirements.md §6).
//
// THE RULING. A course the owner MADE from a summary's proposal (`visit_origin =
// 'summary_made'`, migration 130) and has never logged a dose against is EXCLUDED from the
// two QUIETING uses of a course: correlation suppression (a drug case-enriched across a
// symptom's pairs suppresses its food correlations) and the tier cap (a drug present in both
// arms caps a food finding at Early). Both sit in ONE input, `medicationWindows`, so this file
// decides which regimens build it, and nothing else.
//
// It is KEPT for zero withholding and masking. Those read the regimen rows themselves
// (generate-signal/careContext.ts and lib/maskingSpans.ts through the course facts), never
// `medicationWindows`, and no caller of this file filters what they read. So "0 episodes"
// is never shown while a steroid saved from a visit could be on board, dosed or not.
//
// WHY ONLY `summary_made`. A course saved from a summary carries a name the owner confirmed
// and dates the owner typed; until a dose is logged the record holds no evidence the drug
// was ever given. `summary_added` is a course the owner made by hand and later linked to the
// visit from a proposal: a link changes nothing about the course (spec §6, "a link never
// implies the vet started the course"), so it confounds exactly as it did before the link.
// Ruled with the plan, PM go 2026-12-09.
//
// WHAT "A DOSE LOGGED" MEANS. A dose row whose `medication_id` is the course, on an event
// that is not soft deleted, at ANY date (no lookback: a course dosed long ago and still
// running is a dosed course), with adherence other than `missed` or `refused` (a dose not
// given is no evidence of the drug). A dose logged loose (no `medication_id`) does not credit
// a course: the record cannot say which course it belongs to. It still counts as its own
// point exposure wherever doses feed the engine.
//
// FAILS TOWARD TODAY. With the key off, or when the dose read did not answer in full, the
// regimens come back untouched: the engine is the one that shipped before this file. Only a
// complete read under the key excludes anything.
//
// PURE: no remote import, so generate-signal's pure pipeline and the report's pure layer take
// it with no network (engineFlags.ts's reason). The read is visitOriginCoursesRead.ts.

export const SUMMARY_MADE = 'summary_made'

export interface OriginCourse {
  id: string
  visit_origin?: string | null
}

/** The ids of the courses a summary made: the only ones the dose read is ever asked about. */
export function summaryMadeIds(courses: readonly OriginCourse[]): string[] {
  return courses.filter((c) => c.visit_origin === SUMMARY_MADE).map((c) => c.id).sort()
}

/**
 * The regimens that build the confounder windows. `on` is the engine key
 * (`engines_v3_visit_origin`); `dosed` is the ids of courses with a dose logged, or null when
 * that read did not happen or did not answer in full. Off, or null: the SAME array, so the
 * flag-off engine is the shipped one by identity, not by equality.
 */
export function confounderCourses<T extends OriginCourse>(
  courses: T[],
  on: boolean,
  dosed: ReadonlySet<string> | null,
): T[] {
  if (!on || dosed === null) return courses
  return courses.filter((c) => mayConfound(c.id, c.visit_origin, on, dosed))
}

/**
 * The one predicate, for a caller whose rows are not `OriginCourse`-shaped (generate-report's
 * camelCase rows). False only for a course a summary made, with no dose logged, under the key,
 * over a dose read that answered in full.
 */
export function mayConfound(
  id: string,
  visitOrigin: string | null | undefined,
  on: boolean,
  dosed: ReadonlySet<string> | null,
): boolean {
  if (!on || dosed === null) return true
  return !(visitOrigin === SUMMARY_MADE && !dosed.has(id))
}

/** The pure half of the read: which courses the rows credit. */
export function doseCreditOf(rows: readonly { medication_id: string | null; adherence: string | null }[]): Set<string> {
  const out = new Set<string>()
  for (const r of rows) if (r.medication_id && creditsCourse(r.adherence)) out.add(r.medication_id)
  return out
}

/** A logged dose that is evidence the drug was given. */
export function creditsCourse(adherence: string | null): boolean {
  return adherence !== 'missed' && adherence !== 'refused'
}
