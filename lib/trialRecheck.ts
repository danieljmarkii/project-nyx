// Get ready's trial row, grown into the recheck (TS-8 · CUL-1304;
// `docs/nyx-trial-screen-requirements.md` §0.2 T-3, §8; `docs/nyx-vet-visits-requirements.md`
// §4.1 B1). Pure: `buildWorthRaising` calls it, `components/trialScreen/RecheckQuestions`
// draws it.
//
// ── THE QUESTIONS ARE THE VET'S, THE ANSWERS ARE THE SCREEN'S ────────────────────────
// Dr. Chen's recheck checklist (the Zoetis protocol, the August pass §5.2): has anything
// else gone in her mouth, chewables included · is she eating it · what did the symptoms do ·
// what else is she on · weight. Those five headings, in his order, are the only copy this
// module writes, and none of them states a record fact.
//
// THE HEADING NEVER PROMISES MORE THAN ITS ANSWER HOLDS (adversarial pass, TS-8). The first
// cut asked "…chewable medicine included?" over an answer that counts FEEDINGS only: the
// oral-route lane (a chewable or food-paired dose, `TrialFacts.oralRoute`) is never folded
// into the card's feeding counts, so a logged chewable went unnamed under the question that
// asked for it. The heading asks what the answer answers.
//
// CUL-1342 brings the chewable lane in. The by-mouth answer now also quotes the exposures
// screen's own "Given by mouth" rows (`oralRouteRows`, whose reason is `oralRouteCopy`
// verbatim: keep giving it as prescribed, ask the vet about an unflavoured version, §6.8),
// and the heading carries "chewable medicine included" ONLY when at least one such row is
// under it. Not whenever the read answered: that read may never say "none" (G2, the
// exposures screen draws no group for an empty lane), so a clause over no row would be
// answered by silence, which is what ruling D1 below forbids. An unread or unreadable
// facts read lists nothing and keeps the food-only heading (C-12).
//
// Every answer is QUOTED from a module that already renders it:
//   • the trial's answers come from `buildTrialScreenModel`, the trial screen's own model,
//     so every number here IS the screen's number for the same record, by construction
//     (the AC), not by a second resolver kept in step. Quoting the card directly would
//     have skipped the screen's withholding (S7: no coverage ratio over a pet that may not
//     be eating), and Get ready would have been calmer than the screen;
//   • the medication and weight answers come from the rundown's own tiles, the block
//     printed under this list, so the two can never disagree (CUL-967 is the cost of that
//     rule, stated there; the fix for the duplication is its own call).
// Nothing here counts, windows or re-phrases (G6, CUL-746).
//
// ── A QUESTION THE RECORD CAN'T ANSWER IS LEFT OUT (PM ruling D1, 2026-09-27) ────────
// Never answered with a "none" or a gap line. The case that decided it: a vomiting line
// that did not rise is WITHHELD over a pet that may not be eating, and a heading with nothing under it (or
// "nothing logged") would read as "no vomiting" over exactly that cat. Silence is never
// an answer.
//
// ── ACTIVE TRIALS ONLY (PM ruling D3, 2026-09-27) ─────────────────────────────────────
// Today's trial row renders only while a trial runs (the Home strip's model), and this one
// keeps that scope. An ended trial has no row. CUL-1340 holds the recheck after "This trial
// is done".

import type { TrialScreenModel, TrialScreenTrial } from './trialScreenModel';
import type { Rundown } from './rundown';
import type { TrialFactsState } from '../hooks/useTrialFacts';
import type { TrialPredicateFacts } from './dietTrialFacts';
import type { TrialVetAsk } from './dietTrialCompletion';
import { BLIND_SPOT_QUALIFIER } from './dietTrialCard';
import { oralRouteRows } from './trialExposuresScreen';

/**
 * The facts read Get ready hands `buildTrialScreenModel`: "a trial exists, and no ledger".
 *
 * The screen reads `TrialFacts` for two things only, the day ledger and its freshness
 * gate (`trialScreenModel.ts`), and Get ready draws neither. The gate's job (nothing that
 * counts renders until the read answered FOR THIS PET) is done here by the page's own
 * load, which awaits the trial input for the appointment's pet before building. The
 * parity test proves the record lines and the vomiting sentence equal the screen's with
 * the real facts in place.
 *
 * Get ready DOES read the facts since CUL-1342, for the oral-route lane only, and hands
 * that read to `buildTrialRecheck` (`facts`), never to the screen's model: the model's
 * lines stay the ones the parity test holds, and the dose rows are quoted from the
 * exposures screen instead.
 */
export const NO_LEDGER_FACTS: TrialFactsState = { status: 'ready', facts: null };

export type RecheckQuestionKey = 'by_mouth' | 'eating' | 'symptoms' | 'other_meds' | 'weight';

/** Dr. Chen's order. Pinned by the test; a reorder is a clinical call, not a layout one. */
export const RECHECK_QUESTION_ORDER: readonly RecheckQuestionKey[] = [
  'by_mouth',
  'eating',
  'symptoms',
  'other_meds',
  'weight',
];

/** The eyebrow over the questions. States nothing about the record. */
export const RECHECK_EYEBROW = 'What the vet will ask';

/**
 * The heading for each question. The vet's words, with the pet's name.
 *
 * `chewables` is true only when the by-mouth answer lists at least one logged chewable
 * or food-paired dose (CUL-1342); every other question ignores it.
 */
export function recheckQuestion(key: RecheckQuestionKey, petName: string, chewables: boolean): string {
  switch (key) {
    case 'by_mouth':
      return chewables
        ? `Has ${petName} had anything besides the trial diet, chewable medicine included?`
        : `Has ${petName} had anything besides the trial diet?`;
    case 'eating':
      return `Is ${petName} eating the trial diet?`;
    case 'symptoms':
      return `What have ${petName}’s symptoms done?`;
    case 'other_meds':
      return `What else is ${petName} on?`;
    case 'weight':
      return `What does ${petName} weigh?`;
  }
}

/**
 * One quoted answer.
 *   flag      — a safety register line, drawn as the screen's safety face draws it;
 *   fact      — a record statement, drawn as body text;
 *   quiet     — a qualifier or a denominator, drawn as the screen draws its qualifier.
 */
export interface RecheckAnswer {
  text: string;
  /** A tile's label ("Cerenia") when the answer quotes a rundown tile; null otherwise. */
  label: string | null;
  role: 'flag' | 'fact' | 'quiet';
  /** The vomiting count that carries its last date (T-4). No comparison may take its place (CUL-3660). */
  dated?: true;
}

export interface RecheckQuestion {
  key: RecheckQuestionKey;
  question: string;
  answers: RecheckAnswer[];
  /**
   * The door to the pet's full "Outside the trial diet" list when the dose rows were capped
   * (CUL-1342), else null. On the by-mouth question only. The route is the screen's to
   * build: this module does not know the appointment's pet, and should not.
   */
  doseList: RecheckDoseList | null;
}

/** "See all 7 logged doses given by mouth": the capped dose rows' door to the full list. */
export interface RecheckDoseList {
  label: string;
  /** Every oral-route dose the read holds — the number the label speaks. */
  total: number;
}

/**
 * How many dose rows the recheck prints before pointing at the list (CUL-1342, PM ruling
 * on brief #2, option B). Three because the vet's question is "has anything else gone in"
 * and the newest few dates answer it; a daily chewable on day 40 printed forty rows,
 * burying the four questions below it on the page read aloud in the exam room. The full,
 * dated list is one tap away on the exposures screen, which exists to be that list.
 * Every drug stays NAMED below the cap: each one's reason prints whether or not any of
 * its doses made the cut.
 */
export const RECHECK_DOSE_ROWS_SHOWN = 3;

/**
 * The capped list's door. It speaks the TOTAL (every dose the list it opens holds), never
 * the rows shown or the rows hidden (C-3 / CUL-223: the cap may index, only the total is
 * said). "Given by mouth" is the list's own group title, so the label names what it opens
 * and cannot be read as every medication dose the pet has had.
 */
export function doseListLabel(total: number): string {
  return total === 1
    ? 'See the logged dose given by mouth'
    : `See all ${total} logged doses given by mouth`;
}

export interface TrialRecheck {
  /** The strip's header, verbatim ("Rabbit trial · day 23 of 56"). */
  title: string;
  /** The screen's sub-line ("Royal Canin … · since Sep 4 · ends Oct 29"). */
  subline: string | null;
  questions: RecheckQuestion[];
  /** True when *Is she eating it?* carries a safety register line. The row then leads
   *  the list above the cap, like every other safety row (Principle 3). */
  isSafety: boolean;
  /** What those lines ask, which places the row among the safety rows (`placeSafetyRows`,
   *  CUL-3515). Null on a row with none. Never drawn. */
  ask: TrialVetAsk | null;
}

export interface TrialRecheckArgs {
  /** `buildTrialScreenModel` for this appointment's pet. */
  screen: TrialScreenModel;
  /** The rundown built for this same screen. */
  rundown: Rundown;
  /**
   * Worth raising's weight row, when it fired ("Last weighed Sep 11 — before the last
   * visit"). It FOLDS in here (PM ruling D2): with a trial row on the page the weight is
   * said once, under the vet's question. Null when it did not fire.
   */
  weight: { text: string; detail: string | null } | null;
  /**
   * The intake-decline headlines the list already states in its safety band (the device's
   * own, `input.intakeDecline`). The card's decline register LEADS with that same sentence,
   * so it is dropped here rather than printed twice on the page read aloud (CUL-950's
   * lesson). The ask under it ("needs a call today") stays: the list states it nowhere else.
   */
  statedDeclines: readonly string[];
  /**
   * The predicate facts for this trial (`loadTrialPredicateFacts`, mapped through
   * `recheckFactsState`), read for the oral-route lane: the chewable and food-paired doses
   * the feeding counts never hold. REQUIRED, never defaulted (C-37): anything but a
   * `ready` read with facts lists no dose and keeps the food-only heading, and a default
   * would make that silence the answer by writing nothing.
   */
  facts: TrialFactsState;
  /** Judges "the current year" for the dose dates, as the exposures screen does (H-10). */
  nowMs: number;
}

/**
 * The facts read Get ready made, as the state `buildTrialRecheck` takes.
 *
 * `read` is `loadTrialPredicateFacts`' answer, or `'unreadable'` when it threw. The read
 * is a SECOND read beside the page's `loadDietTrialFacts`, so it is accepted only when it
 * answered for the SAME trial the strip and the screen's model are about (`trialId`, off
 * that input): a trial that ended or was replaced between the two reads would otherwise
 * put one trial's doses under another trial's heading. A mismatch is `unreadable`, never
 * `no_trial` and never an empty lane.
 */
export function recheckFactsState(
  read: TrialPredicateFacts | null | 'unreadable',
  trialId: string | null,
): TrialFactsState {
  if (read === 'unreadable') return { status: 'unreadable' };
  if (read === null) return { status: 'no_trial' };
  if (trialId === null || read.trial.id !== trialId) return { status: 'unreadable' };
  return { status: 'ready', facts: read.facts };
}

export function buildTrialRecheck(args: TrialRecheckArgs): TrialRecheck | null {
  const { screen } = args;
  if (screen.kind !== 'trial' || !isRunning(screen)) return null;

  const stated = new Set(args.statedDeclines);
  const byMouth: RecheckAnswer[] = [];
  const eating: RecheckAnswer[] = [];

  // The safety face's register lines answer the eating question: a trial refusal is the
  // record saying she is not, and an intake decline is the record saying she stopped.
  for (const line of screen.safety ?? []) {
    if (stated.has(line)) continue;
    eating.push({ text: line, label: null, role: 'flag' });
  }

  // The record region, in the screen's order. Two kinds of line answer the eating
  // question rather than the by-mouth one, and they are routed by the ROLE the card gave
  // them, never by matching their text:
  //   • `teach` — "Most of Mochi's logged meals don't yet say how much was eaten" is the
  //     record saying it cannot answer *is she eating it*, which is the honest answer;
  //   • a free-fed trial's `lead` — the topped-up bowl, so "there's no day-by-day count
  //     of what was eaten". The same answer, for Sam's cat. Keyed on the REGISTER
  //     (`screen.freeFed`), never on the state: past the window the state is `overrun`
  //     and the bowl's lead is the same line, and keying on `free_fed` dropped *is she
  //     eating it* from exactly that page (CUL-1554).
  // Everything else (coverage, the exposure sentence, the forward line after a slip, the
  // caveats) is the record of what went in.
  for (const line of screen.facts) {
    if (line.role === 'teach' || (screen.freeFed && line.role === 'lead')) {
      eating.push({ text: line.text, label: null, role: 'fact' });
    } else if (line.role === 'qualifier' || line.role === 'caveat') {
      byMouth.push({ text: line.text, label: null, role: 'quiet' });
    } else {
      byMouth.push({ text: line.text, label: null, role: 'fact' });
    }
  }
  // The trial-level contaminant fact (C2): the trial diet itself carries something, which
  // is an answer to "anything else by mouth" if anything is.
  if (screen.standingNote) {
    byMouth.push({
      text: `${screen.standingNote.title}. ${screen.standingNote.body}`,
      label: null,
      role: 'fact',
    });
  }
  // The oral route (C3, CUL-1342): the exposures screen's own "Given by mouth" rows.
  const oral = oralRouteAnswers(args.facts, args.nowMs);
  const doses = oral.answers;
  byMouth.push(...doses);
  // The LOCKED qualifier, once, on the claim it qualifies (§5.2). Only beside a claim:
  // with nothing above it, it would qualify nothing.
  //
  // A dose row brings the qualifier with it even on a face whose card carries none (a
  // trial refusal withholds the record region): a list of logged doses under "chewable
  // medicine included?" must never read as the whole answer, and a dose given in an
  // unlogged pill pocket or a flavoured tablet is exactly what it cannot hold (B-419,
  // CUL-1353). A floor is the disclosing direction, which S7 lets this page add.
  const qualifier = screen.qualifier ?? (doses.length > 0 ? BLIND_SPOT_QUALIFIER : null);
  if (qualifier && byMouth.some((a) => a.role === 'fact')) {
    byMouth.push({ text: qualifier, label: null, role: 'quiet' });
  }

  // The strip's vomiting sentence, verbatim, and null exactly when the strip withholds it (T-1). On
  // the refusal face the screen also says what T-4 allows: the count, only when at least one was
  // logged, always with its last date (*For the call*, TS-7). Both are quoted where the screen prints
  // both (a rise, CUL-3660), the dated count first: a rise counted over the whole trial says nothing
  // about when the last one was, and Get ready must not say less than the screen.
  const symptoms: RecheckAnswer[] = [];
  if (screen.forTheCall?.vomiting) symptoms.push({ text: screen.forTheCall.vomiting, label: null, role: 'fact', dated: true });
  if (screen.vomiting) symptoms.push({ text: screen.vomiting, label: null, role: 'fact' });

  const answers: Record<RecheckQuestionKey, RecheckAnswer[]> = {
    by_mouth: byMouth,
    eating,
    symptoms,
    other_meds: medAnswers(args.rundown),
    weight: weightAnswers(args.rundown, args.weight),
  };

  const isSafety = eating.some((a) => a.role === 'flag');
  return {
    title: screen.title,
    subline: screen.subline,
    questions: RECHECK_QUESTION_ORDER.flatMap((key) =>
      answers[key].length > 0
        ? [{
            key,
            question: recheckQuestion(key, screen.petName, doses.length > 0),
            answers: answers[key],
            doseList: key === 'by_mouth' ? oral.doseList : null,
          }]
        : [],
    ),
    isSafety,
    // A dropped headline (`stated`) is a fact, so the card's ask is this row's.
    ask: isSafety ? (screen.safetyAsk ?? 'call') : null,
  };
}

/**
 * The exposures screen's oral-route rows, quoted: the newest `RECHECK_DOSE_ROWS_SHOWN`
 * doses (the drug as the label, the screen's own "{date}, {time} · flavoured chewable" as
 * the text), then each distinct `oralRouteCopy` reason once, quiet, over EVERY dose, not
 * only the shown ones. Once, because a daily chewable would otherwise print the same
 * sentence under every dose; over every dose, because the reason names its drug, so a
 * drug whose doses all fall below the cap is still named on the page. When the cap hid
 * any row, `doseList` carries the door to the full list with the total.
 *
 * Empty for anything but an answered read: `unknown` and `unreadable` are never "none
 * logged" (C-12), and an answered read with no dose is left unsaid rather than stated as
 * a zero (G2, the exposures screen's own empty lane).
 */
function oralRouteAnswers(
  state: TrialFactsState,
  nowMs: number,
): { answers: RecheckAnswer[]; doseList: RecheckDoseList | null } {
  const none = { answers: [], doseList: null };
  if (state.status !== 'ready') return none;
  const rows = oralRouteRows(state.facts, nowMs);
  if (!rows || rows.length === 0) return none;
  // Two variables on purpose (C-3): the cap INDEXES the rows, the total is what is SAID.
  const shown = rows.slice(0, RECHECK_DOSE_ROWS_SHOWN);
  const total = rows.length;
  const answers: RecheckAnswer[] = shown.map((r) => ({ text: r.meta, label: r.label, role: 'fact' }));
  const reasons = new Set<string>();
  for (const r of rows) if (r.reason) reasons.add(r.reason.body);
  for (const body of reasons) answers.push({ text: body, label: null, role: 'quiet' });
  const doseList = total > shown.length ? { label: doseListLabel(total), total } : null;
  return { answers, doseList };
}

/** The strip exists only while a trial is active, and this row with it (D3). */
function isRunning(screen: TrialScreenTrial): boolean {
  return screen.state !== 'completed' && screen.state !== 'abandoned' && screen.state !== 'no_trial';
}

/**
 * The rundown's medication tiles, quoted: the Current meds tiles (one per active regimen,
 * or "None active"), THEN the past-12-months courses block, each with its dates and its end
 * register.
 *
 * WHY THE PAST COURSES ARE HERE (adversarial pass, TS-8). The vet's question is about the
 * trial, not about this morning, and the confounder it exists to catch is a drug that quiets
 * the symptom: an antiemetic dose-logged through weeks 2–6 is a dose-derived course, never an
 * active regimen, so the first cut answered *What else is Rex on?* with "None active" under a
 * falling vomiting count and a clean diet: the page read as "the trial worked". The courses
 * are quoted with their own dates rather than filtered to the trial's window, because a
 * filter would be a second window over the population the block below already split (G6);
 * the dates let the vet see the overlap, which is Dr. Chen's call to make, not this page's.
 */
function medAnswers(rundown: Rundown): RecheckAnswer[] {
  const out: RecheckAnswer[] = [];
  for (const t of rundown.tiles.filter((x) => x.key === 'meds')) {
    out.push({ text: t.value, label: t.empty ? null : t.label, role: 'fact' });
  }
  for (const t of rundown.pastMedications ?? []) {
    out.push({ text: t.value, label: t.label, role: 'fact' });
    if (t.detail) out.push({ text: t.detail, label: null, role: 'quiet' });
  }
  return out;
}

/**
 * The same trial row with its vomiting comparison removed, for a page that already prints the
 * Signal's own trial-response sentence (see `buildWorthRaising`). The count with its last date stays:
 * the Signal's sentence has no date (T-4, CUL-3678).
 */
export function withoutUndatedSymptoms(recheck: TrialRecheck): TrialRecheck {
  return {
    ...recheck,
    questions: recheck.questions.flatMap((q) => {
      if (q.key !== 'symptoms') return [q];
      const answers = q.answers.filter((a) => a.dated);
      return answers.length > 0 ? [{ ...q, answers }] : [];
    }),
  };
}

/**
 * The weight: Worth raising's own weight claim when it fired (its date, then the range
 * under it), else the rundown's weight tile (the range and its weigh-in count, or "No
 * weigh-ins logged").
 */
function weightAnswers(
  rundown: Rundown,
  claim: { text: string; detail: string | null } | null,
): RecheckAnswer[] {
  if (claim) {
    const out: RecheckAnswer[] = [{ text: claim.text, label: null, role: 'fact' }];
    if (claim.detail) out.push({ text: claim.detail, label: null, role: 'quiet' });
    return out;
  }
  const tile = rundown.tiles.find((t) => t.key === 'weight');
  if (!tile) return [];
  const out: RecheckAnswer[] = [{ text: tile.value, label: null, role: 'fact' }];
  if (tile.detail) out.push({ text: tile.detail, label: null, role: 'quiet' });
  return out;
}
