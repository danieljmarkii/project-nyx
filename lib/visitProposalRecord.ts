// The record a visit summary's proposals are judged against (Visit summary PR-16, CUL-3037;
// spec §6; round 7 rules 3 and 5, CUL-3034).
//
// READS ONLY. `lib/visitProposals.ts` (pure, PR-15) decides what each proposal offers; this
// module hands it what the phone holds for the visit's pet: every course with the names it
// answers to, every trial with its foods, and every visit (deleted ones included, the claim
// rule's contract). Plus, per course, what the row's context line needs.
//
// THE VISIT'S PET, NEVER THE ACTIVE ONE (C-9, mock G14): the pet comes from the visit row.
//
// S3 (PM, 2026-12-08): doses already logged with no course are NEVER moved by a save. The
// medicine form shows their count and first day, read here (`readLooseDoses`), so the owner
// knows they are there. Moving them is its own flow.

import {
  PROPOSAL_AMBIGUOUS,
  proposalEndedLine,
  proposalOnRecordLine,
  proposalOnThisVisitLine,
} from '../constants/visitSummaryCopy';
import { getDb } from './db';
import { medicineNameKey } from './medicineName';
import { readClaimVisits } from './vetVisitLink';
import { claimLine, visitClaim, type ClaimVisit } from './visitClaim';
import type { ProposalCourse, ProposalRowModel, ProposalTrial } from './visitProposals';

/** What a row's context line says about a course or trial on record. */
export interface ProposalItemFacts {
  title: string;
  startedOn: string | null;
  endedOn: string | null;
  active: boolean;
  /** A course's library item, for its door (`visitCourseHref`). Null for a trial. */
  medicationItemId: string | null;
}

export interface ProposalRecord {
  petId: string;
  visitDay: string;
  visits: ClaimVisit[];
  courses: ProposalCourse[];
  trials: ProposalTrial[];
  facts: Map<string, ProposalItemFacts>;
}

/** A started_at or ended_at as a local day key (DATE columns are already keys). */
function dayOf(raw: string | null): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const t = new Date(raw).getTime();
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The record for one visit, or null when the visit is not on this phone (deleted, or never
 * pulled). Throws on a failed read: the caller keeps every row waiting and says so, never an
 * empty record (C-12).
 */
export async function readProposalRecord(visitId: string): Promise<ProposalRecord | null> {
  const db = getDb();
  // visit-read: anyContact — one row by id, the summary's own visit.
  const visit = await db.getFirstAsync<{ pet_id: string; visited_at: string }>(
    `SELECT pet_id, visited_at FROM vet_visits WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId],
  );
  if (!visit) return null;
  const petId = visit.pet_id;

  const [visits, courseRows, trialRows, foodRows] = await Promise.all([
    readClaimVisits(petId),
    db.getAllAsync<{
      id: string; drug_name: string; medication_item_id: string | null; generic_name: string | null; brand_name: string | null;
      started_at: string | null; ended_at: string | null; status: string;
      vet_visit_id: string | null; visit_origin: string | null;
    }>(
      `SELECT m.id, m.drug_name, m.medication_item_id, i.generic_name, i.brand_name, m.started_at, m.ended_at, m.status,
              m.vet_visit_id, m.visit_origin
         FROM medications m
         LEFT JOIN medication_items_cache i ON i.id = m.medication_item_id
        WHERE m.pet_id = ?`,
      [petId],
    ),
    db.getAllAsync<{
      id: string; food_label: string | null; started_at: string | null; ended_at: string | null;
      status: string; vet_visit_id: string | null; visit_origin: string | null;
    }>(
      `SELECT id, food_label, started_at, ended_at, status, vet_visit_id, visit_origin
         FROM diet_trials WHERE pet_id = ?`,
      [petId],
    ),
    db.getAllAsync<{ diet_trial_id: string; food_label: string }>(
      `SELECT diet_trial_id, food_label FROM diet_trial_foods WHERE pet_id = ? AND deleted_at IS NULL`,
      [petId],
    ),
  ]);

  const facts = new Map<string, ProposalItemFacts>();
  const courses: ProposalCourse[] = courseRows.map((r) => {
    const startedOn = dayOf(r.started_at);
    const endedOn = dayOf(r.ended_at);
    const active = r.status === 'active';
    facts.set(r.id, { title: r.drug_name, startedOn, endedOn, active, medicationItemId: r.medication_item_id });
    return {
      kind: 'course', id: r.id, startedOn, endedOn, active, vetVisitId: r.vet_visit_id,
      names: [r.drug_name, r.generic_name, r.brand_name], visitOrigin: r.visit_origin,
    };
  });

  const foodsByTrial = new Map<string, string[]>();
  for (const f of foodRows) {
    const list = foodsByTrial.get(f.diet_trial_id) ?? [];
    list.push(f.food_label);
    foodsByTrial.set(f.diet_trial_id, list);
  }
  const trials: ProposalTrial[] = trialRows.map((r) => {
    const startedOn = dayOf(r.started_at);
    const endedOn = dayOf(r.ended_at);
    const active = r.status === 'active';
    const foods = [...new Set([...(foodsByTrial.get(r.id) ?? []), ...(r.food_label ? [r.food_label] : [])])];
    facts.set(r.id, { title: r.food_label ?? 'Diet trial', startedOn, endedOn, active, medicationItemId: null });
    return { kind: 'trial', id: r.id, startedOn, endedOn, active, vetVisitId: r.vet_visit_id, foodNames: foods, visitOrigin: r.visit_origin };
  });

  return { petId, visitDay: visit.visited_at.slice(0, 10), visits, courses, trials, facts };
}

/** S3: the doses already logged with no course for this medicine, given (not missed or refused). */
export interface LooseDoses {
  count: number;
  /** The first such dose's local day. */
  firstOn: string;
}

/**
 * Doses logged against a library medicine whose name key is the proposal's, on no course.
 * Never moved by anything here. Null when there are none. A dose whose library item is not
 * the medicine (or has none) is not counted: the record cannot say it is this one.
 */
export async function readLooseDoses(petId: string, name: string): Promise<LooseDoses | null> {
  const key = medicineNameKey(name);
  if (!key) return null;
  const rows = await getDb().getAllAsync<{ generic_name: string; brand_name: string | null; occurred_at: string }>(
    `SELECT i.generic_name, i.brand_name, e.occurred_at
       FROM medication_administrations a
       JOIN events e ON e.id = a.event_id
       JOIN medication_items_cache i ON i.id = a.medication_item_id
      WHERE a.pet_id = ? AND a.medication_id IS NULL AND e.deleted_at IS NULL
        AND (a.adherence IS NULL OR a.adherence NOT IN ('missed', 'refused'))`,
    [petId],
  );
  const days = rows
    .filter((r) => medicineNameKey(r.generic_name) === key || (r.brand_name !== null && medicineNameKey(r.brand_name) === key))
    .map((r) => dayOf(r.occurred_at))
    .filter((d): d is string => d !== null)
    .sort();
  return days.length > 0 ? { count: days.length, firstOn: days[0] } : null;
}

/**
 * The muted line under a row: what the record says about the item the row is about, in the
 * shipped claim words (round 7 rule 3). Null when the row names nothing on record.
 */
export function proposalContext(
  row: ProposalRowModel,
  record: Pick<ProposalRecord, 'visits' | 'courses' | 'trials' | 'visitDay'>,
  visitId: string,
  formatDay: (day: string) => string,
): string | null {
  if (row.waiting) return null;
  if (row.ambiguous) return PROPOSAL_AMBIGUOUS;
  if (row.itemId === null) return null;
  const item = [...record.courses, ...record.trials].find((i) => i.id === row.itemId);
  if (!item) return null;
  if (item.vetVisitId === visitId) {
    const v = visitClaim(item, visitId, record.visits, { ignoreLinkTo: visitId });
    return proposalOnThisVisitLine(v.allowed ? claimLine(v, record.visitDay, formatDay) : null);
  }
  if (!row.verdict) return null;
  const claim = claimLine(row.verdict, record.visitDay, formatDay);
  if (row.action === 'make') return proposalEndedLine(row.name, claim);
  if (row.action === 'add') return proposalOnRecordLine(claim, item.vetVisitId === null);
  return `${claim}.`;
}
