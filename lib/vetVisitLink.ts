// The visit-link guard (CUL-945), in its own module.
//
// WHY IT IS NOT IN `lib/vetVisits.ts`, where it was first written. That file is the
// companion's whole model — three screens' reads and every one of its writes — and
// the two callers of the check below (`startRegimen`, `startDietTrial`) are reachable
// from HOME's import closure through a chain of type-only imports. Importing the
// model from them pulled ~1,400 lines of visit reads and writes into that closure,
// and `guards/homeWrites.test.ts` said so on the first run: three raw-SQL mutations
// suddenly inside the set it scans for a third Home write class.
//
// The guard was right and a marker would have been the wrong answer — nothing here
// is a Home write, the CLOSURE was the problem. So the check lives in a module that
// holds one SELECT and no mutation at all: small enough to sit in any bundle graph,
// and narrow enough that its presence in one says nothing about what that graph can
// write. C-33's rule, arrived at from the other side: scope by measurement.

import { getDb } from './db';
import { visitClaim, type ClaimItemKind, type ClaimVerdict, type ClaimVisit } from './visitClaim';

/**
 * A visit link this device can see is not this pet's.
 *
 * Its own class rather than a bare `Error` so a caller can tell it from a database
 * failure and say something true: the record was NOT written, and the reason is the
 * link rather than anything the owner typed. The message is a diagnostic, never
 * owner-facing — `guards/ownerFacingCopy.test.ts` forbids a display sink reading a
 * string off an error, and the call sites map this to their own copy.
 */
export class VetVisitLinkRefused extends Error {
  constructor(readonly vetVisitId: string, readonly petId: string) {
    super(`vet visit ${vetVisitId} does not belong to pet ${petId}`);
    this.name = 'VetVisitLinkRefused';
  }
}

/**
 * Does this visit belong to this pet, on this device?
 *
 * WHY THIS EXISTS AT ALL. Migration 067's `enforce_vet_visit_link_same_pet` raises
 * `23514` for a link across pets or accounts, and `23514` is TERMINAL
 * (`lib/syncQueue.ts`), so the FIRST push quarantines. What is lost is not the link
 * but the WHOLE PRESCRIPTION — drug, dose, schedule, indication — never recorded
 * server-side while it goes on rendering locally on Home, the widget and the
 * rundown. `updateRegimen` cannot clear the column (by design: provenance is set
 * once), so an owner edit re-arms the row and it re-quarantines. Permanently.
 * That is CUL-945, and it was latent only because no caller passed a link until VV-4.
 *
 * So the device answers first. `false` for a visit that is missing, soft-deleted, or
 * another pet's — a missing visit is refused rather than waved through, because the
 * server will refuse it too and the owner is standing here now.
 *
 * KNOWN LIMIT, stated rather than implied: a device that has not yet hydrated a
 * visit another device logged will answer `false` for a link that would in fact be
 * legal. That is the safe direction — it costs a provenance link the owner can set
 * later from the record, where the bricked state costs the prescription.
 */
export async function visitIsForPet(visitId: string, petId: string): Promise<boolean> {
  // visit-read: anyContact — the same-pet link check: a course may be started from any contact.
  const rows = await getDb().getAllAsync<{ id: string }>(
    `SELECT id FROM vet_visits WHERE id = ? AND pet_id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId, petId],
  );
  return rows.length > 0;
}

/**
 * Every `vet_visits` row for a pet as the claim rule needs it, DELETED ONES INCLUDED: a
 * link to a deleted visit is no tie, and only the deleted row tells that apart from a link
 * to a visit this phone has not received (`visitClaim`). Lives here, not in
 * `lib/vetVisits.ts`, for the reason at the top of this file: the two start writers need
 * it, and it is one SELECT.
 */
export async function readClaimVisits(petId: string): Promise<ClaimVisit[]> {
  // visit-read: anyContact — the claim rule orders an item against every contact for the pet.
  const rows = await getDb().getAllAsync<{ id: string; visited_at: string; deleted_at: string | null }>(
    `SELECT id, visited_at, deleted_at FROM vet_visits WHERE pet_id = ?`,
    [petId],
  );
  return rows.map((v) => ({ id: v.id, day: v.visited_at, deleted: v.deleted_at != null }));
}

/**
 * A start as a LOCAL day key: a day key as it is, an instant read in the device's zone, as
 * the attach path's `startDayOf` does (both writers pass day keys today). Kept here rather
 * than imported so this module stays one SELECT and the pure rule.
 */
function localDayOf(raw: string | null): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const t = new Date(raw).getTime();
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** What a start writer did with the visit it was handed. */
export interface NewRecordVisitLink {
  kind: ClaimItemKind;
  /** True when the new row names the visit. */
  linked: boolean;
  /** The rule's answer. On a refusal the caller says why with `claimLine`. */
  verdict: ClaimVerdict;
  /** The visit's own day, which `claimLine` takes. */
  visitDay: string;
}

/**
 * May a course or trial being STARTED now name this visit (CUL-3053)?
 *
 * THE SAME RULE AS ATTACH. A start from a visit writes the link in its own INSERT, which
 * made it the one path that set `vet_visit_id` without D3 (`lib/visitClaim.ts`): an owner
 * reopening the Sep 16 visit in December and starting a course dated Dec 1 tied it to
 * Sep 16 although Nov 14 sat between, and the report printed "Started:" under the wrong
 * visit. The new record has no link yet, is running, and has no end, so the rule reduces
 * to: began on or after the visit's day and before the next live visit's day, or began
 * earlier (a back-dated start) and is running on it.
 *
 * Run AFTER `visitIsForPet`: a visit that is not this pet's stays a refusal that writes
 * nothing (CUL-945, whose cost is the whole prescription). A claim this rule refuses costs
 * only the link, so the record saves without it and the caller says why.
 */
export async function claimNewRecordLink(
  kind: ClaimItemKind,
  petId: string,
  visitId: string,
  startedOn: string | null,
  /** CUL-3037: a record saved already over (a course from a visit summary with its end day).
   *  It reaches the rule, so one that ended before the visit is refused (`ended_before`) like
   *  every other writer's, and never prints under a visit it did not run on. Absent: running. */
  endedOn: string | null = null,
): Promise<NewRecordVisitLink> {
  const visits = await readClaimVisits(petId);
  const verdict = visitClaim(
    { kind, id: '', startedOn: localDayOf(startedOn), endedOn: localDayOf(endedOn), active: endedOn === null, vetVisitId: null },
    visitId,
    visits,
  );
  const visitDay = visits.find((v) => v.id === visitId)?.day ?? '';
  return { kind, linked: verdict.allowed, verdict, visitDay };
}
