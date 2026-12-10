// What each proposal on a visit summary offers, against the record (Visit summary PR-15,
// CUL-3036; spec §6; round 7 critique rules 2 to 6, CUL-3034).
//
// PURE. The server decides WHAT may be proposed (supabase/functions/summarize-visit/
// proposals.ts: a medicine by name, never a dose, a date, a length, a diagnosis or an opinion).
// This module decides what each proposal is AGAINST THE RECORD the phone holds: a course to
// make, a course already there to add to this visit, or one already on it. PR-16 draws the rows
// (ProposalRow) and wires the forms; nothing here writes.
//
// THE MATCH IS EXACT ON THE NAME KEY (lib/medicineNameKey.ts): a course matches when its own
// name, its library item's generic name or its brand name has the proposal's key. No
// abbreviation, synonym or substring: "Pred" never resolves to a course named prednisolone, and
// a class word never reaches here (the server proposes none) and would match nothing if it did
// (round 7 rule 2, G1). A miss is the safe side: it offers the medicine form, whose own library
// search finds the course, rather than claiming a course the words may not mean.
//
// A TRIAL is matched from a line under *What was decided* that names one of the trial's foods by
// its whole product name, two words or more (a one-word name is too often a protein or a class:
// "rabbit"). A trial is only ever linked, never made, from a summary.
//
// THE STATE IS THE CLAIM RULE'S (lib/visitClaim.ts), the one the *Add to this visit* sheet and
// every link writer already call, so what a row offers and what the writer accepts cannot
// disagree (round 7 rule 3). An item already on this visit shows how it got there (rule 4):
// Saved here (made from this summary), Linked (added from it), or You set it (linked by hand or by
// the chips). "On record" shows only while an add remains.
//
// NOTHING OF A KIND ACTS UNTIL ITS RECORD READ ANSWERS (rule 5): `courses` or `trials` null means
// the read has not answered, and every row of that kind is `waiting`, with no action.
// OUT OF DATE (rule 6): every action stays, marked `disabled: 'stale'`, so the row dims its
// action and keeps its words.

import { medicineNameKey } from './medicineName';
import { visitClaim, type ClaimItem, type ClaimVerdict, type ClaimVisit } from './visitClaim';
import type { SummaryLine, SummaryProposal } from './visitSummaryModel';

/** A course as the matcher needs it: the claim rule's item plus its names and its origin. */
export interface ProposalCourse extends ClaimItem {
  kind: 'course';
  /** `drug_name`, then the library item's generic and brand names, as stored (null when unset). */
  names: readonly (string | null)[];
  /** `medications.visit_origin` (migration 130). */
  visitOrigin: string | null;
}

export interface ProposalTrial extends ClaimItem {
  kind: 'trial';
  /** Each trial food's product name, as the owner sees it. */
  foodNames: readonly string[];
  visitOrigin: string | null;
}

/** Round 7 rule 4: one badge per state. Null draws no badge. */
export type ProposalBadge = 'on_record' | 'linked' | 'saved_here' | 'you_set_it' | null;

/** `make`: open the medicine form with the name set. `add`: add the item on record to this visit. */
export type ProposalAction = 'make' | 'add' | null;

export interface ProposalRowModel {
  key: string;
  kind: 'course' | 'trial';
  /** The medicine's name as the notes write it, or the trial food's name as the record holds it. */
  name: string;
  /** The decided line's words, shown beside the row and the form. */
  quote: string;
  pointer: SummaryLine['pointer'];
  /** The course or trial on record the row is about, if any. */
  itemId: string | null;
  badge: ProposalBadge;
  action: ProposalAction;
  /** The claim rule's verdict for `itemId`, for `claimLine`; null when there is no single item. */
  verdict: ClaimVerdict | null;
  /** Two items on record match and more than one could be added: the row adds neither. */
  ambiguous: boolean;
  /** The record read for this kind has not answered: no action yet. */
  waiting: boolean;
  disabled: 'stale' | null;
}

export interface ProposalInput {
  visitId: string;
  /** Every `vet_visits` row for the pet, deleted ones included (visitClaim's contract). */
  visits: readonly ClaimVisit[];
  proposals: readonly SummaryProposal[];
  decided: readonly SummaryLine[];
  /** Null until the course read answers. */
  courses: readonly ProposalCourse[] | null;
  /** Null until the trial read answers. */
  trials: readonly ProposalTrial[] | null;
  stale: boolean;
}

const badgeOnThisVisit = (origin: string | null): ProposalBadge =>
  origin === 'summary_made' ? 'saved_here' : origin === 'summary_added' ? 'linked' : 'you_set_it';

/** The row's state for the items on record whose name matched. */
function stateFor(
  matches: readonly (ProposalCourse | ProposalTrial)[],
  input: ProposalInput,
  none: ProposalAction,
): Pick<ProposalRowModel, 'itemId' | 'badge' | 'action' | 'verdict' | 'ambiguous'> {
  const here = matches.find((m) => m.vetVisitId === input.visitId);
  if (here) {
    return { itemId: here.id, badge: badgeOnThisVisit(here.visitOrigin), action: null, verdict: null, ambiguous: false };
  }
  if (matches.length === 0) return { itemId: null, badge: null, action: none, verdict: null, ambiguous: false };
  const judged = matches.map((m) => ({ m, v: visitClaim(m, input.visitId, input.visits) }));
  const allowed = judged.filter((j) => j.v.allowed);
  if (allowed.length === 1) {
    return { itemId: allowed[0].m.id, badge: 'on_record', action: 'add', verdict: allowed[0].v, ambiguous: false };
  }
  if (allowed.length > 1) return { itemId: null, badge: null, action: null, verdict: null, ambiguous: true };
  // On record, and the rule refuses every one. When every match is a course that ENDED before
  // the visit (mock G1, ratified 2026-12-08: "Your Motozol: started Jul 16, ended before this
  // visit. This would be a new one."), the vet started a new one: the row offers the form, names
  // the old course and never reopens it. Team call, CUL-3037 (Data Scientist). Any other refusal
  // (on another visit, started after a later visit, no start on record) offers nothing, never a
  // second course of the same drug.
  const first = judged[0];
  const allEnded = judged.every((j) => !j.v.allowed && (j.v.reason === 'ended_before' || j.v.reason === 'ended_undated'));
  return { itemId: first.m.id, badge: null, action: none === 'make' && allEnded ? 'make' : null, verdict: first.v, ambiguous: false };
}

/** Whole words of `phrase` inside `text`, both keyed: a trial food named in full. */
function namesWhole(text: string, phrase: string): boolean {
  const key = medicineNameKey(phrase);
  if (key.split(' ').length < 2) return false;
  const hay = ` ${medicineNameKey(text).replace(/[^\p{L}\p{N}'/ -]+/gu, ' ').replace(/\s+/g, ' ')} `;
  return hay.includes(` ${key} `);
}

export function proposalRows(input: ProposalInput): ProposalRowModel[] {
  const rows: ProposalRowModel[] = [];
  const disabled = input.stale ? ('stale' as const) : null;

  const seen = new Set<string>();
  for (const p of input.proposals) {
    const key = medicineNameKey(p.name);
    // One row per name key (the server sends one per normalised name; a row key must be unique).
    if (seen.has(key)) continue;
    seen.add(key);
    const base = { key: `medicine:${key}`, kind: 'course' as const, name: p.name, quote: p.quote, pointer: p.pointer, disabled };
    if (input.courses === null) {
      rows.push({ ...base, itemId: null, badge: null, action: null, verdict: null, ambiguous: false, waiting: true });
      continue;
    }
    const matches = input.courses.filter((c) => c.names.some((n) => typeof n === 'string' && n.trim().length > 0 && medicineNameKey(n) === key));
    rows.push({ ...base, ...stateFor(matches, input, 'make'), waiting: false });
  }

  if (input.trials !== null) {
    // A line whose words left the notes points at nothing, so it offers nothing.
    const live = input.decided.filter((l) => !(l.pointer.source === 'notes' && l.pointer.removed));
    for (const t of input.trials) {
      const food = t.foodNames.find((f) => live.some((l) => namesWhole(l.text, f)));
      if (!food) continue;
      const line = live.find((l) => namesWhole(l.text, food))!;
      rows.push({
        key: `trial:${t.id}`,
        kind: 'trial',
        name: food,
        quote: line.text,
        pointer: line.pointer,
        ...stateFor([t], input, null),
        waiting: false,
        disabled,
      });
    }
  }
  return rows;
}

/** Round 7 rule 4: the heading once nothing on the section can act. */
export function anyActionLeft(rows: readonly ProposalRowModel[]): boolean {
  return rows.some((r) => r.action !== null || r.waiting);
}
