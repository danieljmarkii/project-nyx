// Whether two saved eating warnings are one (CUL-3560, CUL-3606). Pure, with no runtime import: the
// row every screen shares (`lib/signalKept.ts`) and the page before a visit (`lib/getReady.ts`) ask it.
//
// WHY BESIDE `findingIdentity` AND NOT INSIDE IT. The identity is one key a trigger, and the server
// follows a warning's saved stamps by it, so a new key there would stop every old stamp matching. One
// build holds one decline a trigger at most, so the identity is enough for a row as it was saved. Two
// builds put side by side can hold two, and a refusal of a second food is the one a vet most needs.
import { findingIdentity } from './findingIdentity';
import type { IntakeDeclineFinding, SignalFinding } from './signal';

/** A food's label as it is compared: case and spacing are how it was typed, never another food. */
export function foldLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** What tells apart two declines of one trigger: the food refused, or that every meal was. Empty when
 *  the card says neither. */
function factOf(f: IntakeDeclineFinding): string {
  if (f.trigger === 'consecutive_low') return f.allRefused === true ? 'refused' : '';
  // A row read again for a second time can hold a label that is not text; it names no food.
  const label: unknown = f.trigger === 'refused_normal_food' ? f.refusedFoodLabel : null;
  return typeof label === 'string' ? foldLabel(label) : '';
}

/**
 * Whether two saved declines are one: a refusal of another food is another fact, though both are saved
 * under one trigger, and so is a day of nothing but refusals beside a dip. A food only one of them names
 * is not shown to be the same, so both stand: one refusal said twice, never a second one lost.
 */
export function sameSavedDecline(a: IntakeDeclineFinding, b: IntakeDeclineFinding): boolean {
  return a.trigger === b.trigger && factOf(a) === factOf(b);
}

/** Whether two cards state one warning. */
export function sameWarning(a: SignalFinding, b: SignalFinding): boolean {
  if (findingIdentity(a) !== findingIdentity(b)) return false;
  return a.type !== 'intake_decline' || b.type !== 'intake_decline' || sameSavedDecline(a, b);
}

/** The key a card's door carries: its identity, and what tells it from another decline of its trigger.
 *  Two cards share one exactly when `sameWarning`. */
export function warningCardKey(f: SignalFinding): string {
  const fact = f.type === 'intake_decline' ? factOf(f) : '';
  return fact === '' ? findingIdentity(f) : `${findingIdentity(f)}:${fact}`;
}
