import { carriesFloorAsk, placeSafetyRows, sameVomitingSnapshot, type WorthRaising, type WorthRaisingRow } from './getReady';
import { intakeSentenceAt, isStoodDown, safetyAskLevel, stoodDownExpired, warningUrgency } from './signalCopy';
import { sameWarning } from './sameDecline';
import { withWarningsBeside } from './signalKept';
import type { SignalFinding } from './signal';
import { FROM_LAST_CHECK, vomitingProvenRise } from './dietTrialCard';
import { RECHECK_QUESTION_ORDER, recheckQuestion, type RecheckAnswer, type RecheckQuestion } from './trialRecheck';
import { worthRaisingChangesAtMs } from './visitClock';

// What a rebuild may NOT take off the page (CUL-2952). The list is rebuilt whenever the
// owner comes back to it, and a rebuild can fail two ways: it throws, or it answers with a
// read missing (the Signal's cache is a network read; unlocked on a clinic's Wi-Fi it often
// does not answer). Either way the rows that read produced last time are gone from the new
// answer, and committing it would withdraw a warning the owner has already read, for a
// generic line. So those rows are carried, and each says it was read earlier: on the page
// through its source label, and in *Copy as text*, which prints that label.
//
// Carried, never re-judged on the record: a carried row is the sentence as it was built,
// marked instead of drawn as current. ONE exception, and only toward the louder side
// (CUL-2954, adversarial pass 1): the CLOCK. An intake card's softer ask is the floor ask
// once the cat passes 24 hours without a good meal, and that needs no read, only the time.
// So a carried Signal row is re-timed through `intakeSentenceAt`, the predicate Home and the
// build ask, at the rebuild's clock. It can only firm the ask (the function returns the
// sentence unchanged unless the floor is met), so no reassurance comes back this way. And the
// carried findings' own next instant goes into `changesAtMs`, so a page left open still wakes
// for a mark that only a carried row knows.

/** Added to a carried row's source label: "from the Signal, read earlier". */
export const READ_EARLIER = ', read earlier';

/** The rebuild's clock and the RECORD's pet name, for re-timing a carried row (CUL-2954). */
export interface CarryClock {
  petName: string;
  nowMs: number;
}

/** A row's sentence at the clock: an intake card's ask firmed to the floor once it is due. */
function textAt(row: WorthRaisingRow, clock: CarryClock | undefined): string {
  return clock && row.finding ? intakeSentenceAt(row.finding, clock.petName, row.text, clock.nowMs) : row.text;
}

/** A stood-down line past its TTL: a line about absence is never shown past its clock. */
function expiredAt(row: WorthRaisingRow, clock: CarryClock | undefined): boolean {
  return Boolean(clock && row.finding && isStoodDown(row.finding) && stoodDownExpired(row.finding, clock.nowMs));
}

/** The trial row's safety lines, as its recheck prints them. */
function flagLines(row: WorthRaisingRow): string[] {
  return (row.recheck?.questions ?? []).flatMap((q) => q.answers.filter((a) => a.role === 'flag').map((a) => a.text));
}

/**
 * Whether the trial's earlier safety row stays past a trial that could not be read (CUL-3545).
 *
 * The row's `text` is only the trial's title, which a row read today without its facts prints
 * too, so "already said" is asked of its safety LINES, never of the title. Beside a row read
 * today about another trial it goes: that the trial changed is something the read did answer. It
 * goes too beside a row whose safety lines were all read, when only another of its lines was not.
 */
function trialRowStays(row: WorthRaisingRow, next: WorthRaising): boolean {
  if (!next.trialUnavailable) return false;
  const now = next.rows.find((r) => r.source === 'trial');
  if (!now) return true;
  if (now.trialId !== row.trialId || now.trialSafetyRead === true) return false;
  // The new row is the held warning alone: an earlier one read whole also says what the vomiting did
  // and what else was eaten (CUL-3574).
  if (now.trialRowUnread && !row.trialRowUnread) return true;
  const lines = flagLines(row);
  const said = new Set(flagLines(now));
  return !(lines.length > 0 && lines.every((l) => said.has(l)));
}

/** Whether a new trial row that is a held warning alone is already said by an earlier row that stays.
 *  One about a decline read today goes only while the eating check's own row says it as today's. */
function heldAlreadySaid(now: WorthRaisingRow, next: WorthRaising, stays: readonly WorthRaisingRow[]): boolean {
  if (!now.trialRowUnread) return false;
  if (!now.fromBefore && !next.rows.some((r) => r.source === 'intake' && r.isSafety && !r.fromBefore)) return false;
  const same = stays.filter((r) => r.source === 'trial' && r.trialId === now.trialId);
  const said = new Set(same.flatMap(flagLines));
  return same.length > 0 && flagLines(now).every((l) => said.has(l));
}

/**
 * A carried trial row brought up to what the phone last found about the food and the vomiting (CUL-3637).
 * Another screen can have read either since this row was built, and this row would say the older one. A
 * newer count replaces its vomiting answer, as the rise where the counts prove one and else dated, and one is added where a
 * decline had left the answer out; a newer note replaces its note. Where the newer read found none, or
 * the trial is over, the old one goes. A row of `next` saying the count itself takes it off this one,
 * but for the count with its last date, which goes only where that row says it too (T-4, CUL-3660), and
 * comes back when that row goes (CUL-3686).
 */
function withLatestFindings(row: WorthRaisingRow, next: WorthRaising, dropped: ReadonlySet<WorthRaisingRow>, petName: string): WorthRaisingRow {
  const known = next.trialLatest;
  const said = row.trialSaid;
  if (row.source !== 'trial' || !row.recheck || !known || !said) return row;
  const latest = known.trialId === row.trialId ? known : { counts: null, note: null, riseLine: null, countLine: null };
  const byKey = new Map(row.recheck.questions.map((q) => [q.key, q]));
  const symptomsOf = (r: WorthRaisingRow) => r.recheck?.questions.find((q) => q.key === 'symptoms')?.answers ?? [];
  const rowsNow = next.rows.filter((r) => !dropped.has(r) && r.source === 'trial' && r.trialId === row.trialId);
  const answersNow = rowsNow.flatMap(symptomsOf);
  const saidNow = answersNow.length > 0 || next.rows.some((r) =>
    !dropped.has(r) &&
    r.source === 'signal' && r.finding !== undefined && sameVomitingSnapshot(r.finding, latest.counts ?? null));
  // The episodes themselves: a day going by with none is nothing new to say.
  const episodes = (c: typeof said.counts) => (c ? [c.trialCount, c.baselineCount, c.trialLastEpisodeDayIndex].join() : '');
  const moved = latest.counts !== undefined && episodes(latest.counts) !== episodes(said.counts);
  const had = byKey.get('symptoms');
  const fact = (text: string | null | undefined): RecheckAnswer[] => (text ? [{ text, label: null, role: 'fact' }] : []);
  const undated = (had?.answers ?? []).filter((a) => !a.dated);
  // Only a row dating the latest count takes this row's: one built before it was counted would hide it.
  const datedNow = rowsNow.some((r) =>
    symptomsOf(r).some((a) => a.dated) && (latest.counts === undefined || episodes(r.trialSaid?.counts) === episodes(latest.counts)));
  const proven = vomitingProvenRise(latest.counts);
  const hadDated = (had?.answers ?? []).filter((a) => a.dated);
  let dated = datedNow ? [] : hadDated;
  // The newer count goes on with its date unless this row says it as a rise. A row saying it now without
  // one may be gone at the next rebuild, and the count with it (CUL-3686).
  const owed = moved || said.leftDated === true || (saidNow && undated.length > 0 && !proven);
  if (!datedNow && owed && (dated.length > 0 || said.leftDated || saidNow || !(proven && latest.riseLine))) {
    dated = fact(latest.countLine).map((a) => ({ ...a, dated: true as const }));
  }
  const leftDated = datedNow && (moved || said.leftDated === true || hadDated.length > 0 || (undated.length > 0 && !proven));
  let rest: RecheckAnswer[] = [];
  if (!saidNow) {
    rest = moved ? [] : undated;
    // A row of an earlier page said the rise and is gone, so it comes back. Beside a dated count, only
    // one the counts prove: that row may never have said a comparison, and the count is there already.
    if (rest.length === 0 && (dated.length === 0 || proven)) rest = fact(latest.riseLine);
  }
  if (dated.length + rest.length === 0) byKey.delete('symptoms');
  else {
    byKey.set('symptoms', {
      key: 'symptoms', doseList: null, question: had?.question ?? recheckQuestion('symptoms', petName, false), answers: [...dated, ...rest],
    });
  }
  if (latest.note !== undefined && JSON.stringify(latest.note) !== JSON.stringify(said.note)) {
    const old = said.note ? `${said.note.title}. ${said.note.body}` : null;
    const mine = byKey.get('by_mouth');
    const kept = (mine?.answers ?? []).filter((a) => old === null || (a.text !== old && a.text !== `${old} ${FROM_LAST_CHECK}`));
    const answers = latest.note
      ? [{ text: `${latest.note.title}. ${latest.note.body} ${FROM_LAST_CHECK}`, label: null, role: 'fact' as const }, ...kept]
      : kept;
    if (answers.some((a) => a.role === 'fact')) {
      byKey.set('by_mouth', { ...(mine ?? { key: 'by_mouth', doseList: null, question: recheckQuestion('by_mouth', petName, false) }), answers });
    } else byKey.delete('by_mouth');
  }
  const questions = RECHECK_QUESTION_ORDER.flatMap((k) => byKey.get(k) ?? []);
  const trialSaid = {
    counts: latest.counts === undefined ? said.counts : latest.counts,
    note: latest.note === undefined ? said.note : latest.note,
    ...(leftDated ? { leftDated: true as const } : {}),
  };
  return { ...row, trialSaid, recheck: { ...row.recheck, questions } };
}

/** Two carried rows of one trial say a proven rise once, and one dated count once: the first of them. The
 *  rise comes back by itself when the row saying it goes; the count is marked as left, so it does too. */
function vomitingSaidOnce(rows: readonly WorthRaisingRow[], next: WorthRaising): WorthRaisingRow[] {
  const proven = vomitingProvenRise(next.trialLatest?.counts);
  const seen = new Set<string>();
  return rows.map((row) => {
    if (row.source !== 'trial' || !row.recheck) return row;
    const keyOf = (a: RecheckAnswer) => `${row.trialId}|${a.text.replace(` ${FROM_LAST_CHECK}`, '').replace(' (read earlier)', '')}`;
    const symptoms = row.recheck.questions.find((q) => q.key === 'symptoms')?.answers ?? [];
    const answers = symptoms.filter((a) => !seen.has(keyOf(a)) || !(a.dated ? row.trialSaid : proven));
    for (const a of symptoms) seen.add(keyOf(a));
    if (answers.length === symptoms.length) return row;
    const left = symptoms.some((a) => a.dated && !answers.includes(a));
    const questions = row.recheck.questions.flatMap((q) => (q.key !== 'symptoms' ? [q] : answers.length > 0 ? [{ ...q, answers }] : []));
    return {
      ...row, recheck: { ...row.recheck, questions },
      ...(left ? { trialSaid: { ...row.trialSaid, leftDated: true as const } } : {}),
    };
  });
}

const fromRundown = (q: RecheckQuestion): boolean => q.key === 'other_meds' || q.key === 'weight';

/** A carried trial row with the meds and weight answers of the new row it stands in for: the rundown
 *  gave them now, and an overdue weigh-in is said nowhere else once the trial's row holds it. */
function withRundownAnswersOf(row: WorthRaisingRow, dropped: readonly WorthRaisingRow[]): WorthRaisingRow {
  const now = row.source === 'trial' && row.recheck ? dropped.find((r) => r.source === 'trial' && r.trialId === row.trialId) : undefined;
  const answers = now?.recheck?.questions.filter(fromRundown) ?? [];
  if (!row.recheck || answers.length === 0) return row;
  // Both are last in the vet's order, so they go after what the row kept.
  return { ...row, recheck: { ...row.recheck, questions: [...row.recheck.questions, ...answers] } };
}

/** The meds and weight answers are quoted from the rundown, which answered this time: an earlier
 *  copy of them could contradict the page's own, so a carried trial row leaves them out. */
function withoutRundownAnswers(row: WorthRaisingRow): WorthRaisingRow {
  if (row.source !== 'trial' || !row.recheck) return row;
  const questions = row.recheck.questions.filter((q) => !fromRundown(q));
  return { ...row, recheck: { ...row.recheck, questions } };
}

/** Each row's id made its own: a row carried twice over can meet the id of one carried before. */
function withOwnIds(rows: readonly WorthRaisingRow[]): WorthRaisingRow[] {
  const used = new Set<string>();
  return rows.map((r) => {
    let id = r.id;
    for (let n = 2; used.has(id); n += 1) id = `${r.id}-${n}`;
    used.add(id);
    return id === r.id ? r : { ...r, id };
  });
}

function carried(row: WorthRaisingRow, clock: CarryClock | undefined): WorthRaisingRow {
  // CUL-2965 (adversarial pass 1, B1): a device intake row carried past a read that did not
  // answer takes the floor's words (`floorIfUnread`, set only for a pet that is not a dog):
  // nobody can say the cat ate well since, and an unchecked floor counts as met.
  const text = row.source === 'intake' && row.floorIfUnread ? row.floorIfUnread : textAt(row, clock);
  if (row.fromBefore) return text === row.text ? row : { ...row, text };
  return { ...row, text, id: `before-${row.id}`, sourceLabel: `${row.sourceLabel}${READ_EARLIER}`, fromBefore: true };
}

/**
 * The list with its safety rows placed again, by the build's own rule (`placeSafetyRows`), for
 * rows whose words were just firmed (CUL-3506): a row that now says to call is not left where
 * its softer sentence stood. The optional rows keep their order, under the band.
 */
function placedAgain(rows: readonly WorthRaisingRow[], clock: CarryClock | undefined): WorthRaisingRow[] {
  return [...placeSafetyRows(rows.filter((r) => r.isSafety), clock?.nowMs), ...rows.filter((r) => !r.isSafety)];
}

/** The earliest future instant among `own` and the given rows' findings (CUL-2954). */
function changesAt(
  own: number | null | undefined,
  rows: readonly WorthRaisingRow[],
  clock: CarryClock | undefined,
  only: (r: WorthRaisingRow) => boolean = (r) => r.fromBefore === true,
): number | null {
  if (!clock) return own ?? null;
  const fromRows = worthRaisingChangesAtMs(
    rows.flatMap((r) => (only(r) && r.finding ? [r.finding] : [])),
    clock.nowMs,
  );
  const mine = typeof own === 'number' && own > clock.nowMs ? own : null;
  if (mine === null) return fromRows;
  if (fromRows === null) return mine;
  return Math.min(mine, fromRows);
}

/** Every number a card holds, by its place in it. */
const numbersOf = (card: object, at = ''): string[] =>
  Object.entries(card).flatMap(([k, v]) => (typeof v === 'number' ? [`${at}${k}=${v}`] : v && typeof v === 'object' ? numbersOf(v as object, `${at}${k}.`) : []));

/** Whether two cards about one warning hold the same counts. A refused food's sentence says none. */
function sameCounts(a: SignalFinding, b: SignalFinding): boolean {
  if (a.type === 'intake_decline' && a.trigger === 'refused_normal_food') return true;
  return numbersOf(a).sort().join() === numbersOf(b).sort().join();
}

/** Whether `a` asks sooner than `b`, about one warning, over counts that are not `b`'s (CUL-3560). Then `b`
 *  is not taken out for it: it may be the one that says how bad it has become. */
export function soonerOverOtherCounts(a: SignalFinding, b: SignalFinding, nowMs?: number): boolean {
  if (!sameWarning(a, b) || sameCounts(a, b)) return false;
  const later = warningUrgency(b, nowMs) - warningUrgency(a, nowMs);
  return later > 0 || (later === 0 && a.type !== 'incident_red_flag' && safetyAskLevel(a, nowMs) > safetyAskLevel(b, nowMs));
}

/** Of an earlier Signal row and one the new answer prints about the same warning, which are said
 *  (CUL-3560): the one that asks for more, then says more, then is the new answer's. One saved card twice
 *  is the row the owner has already read, unless the new answer states it as current. Both where neither
 *  stands for the other (two photos, two foods refused), and where the earlier one asks sooner over other
 *  counts, whoever made it ask: neither the call nor the newer count is the one dropped. */
function saidOf(before: WorthRaisingRow, now: WorthRaisingRow, clock: CarryClock | undefined): { before: boolean; now: boolean } {
  const [b, n] = [before.finding, now.finding];
  if (!b || !n || !sameWarning(b, n)) return { before: true, now: true };
  const oneCard = JSON.stringify(b) === JSON.stringify(n);
  const [bCalls, nCalls] = [carriesFloorAsk(carried(before, clock).text), carriesFloorAsk(now.text)];
  if (bCalls && !nCalls) return { before: true, now: !oneCard && !sameCounts(b, n) };
  if (oneCard && now.fromBefore && bCalls === nCalls) return { before: true, now: false };
  try {
    const rowOf = (text: string, finding: typeof b) =>
      ({ signalText: null, isBuilding: false, coverage: [], generatedAt: null, expiresAt: '', findings: [{ rank: 0, text, finding }] });
    const left = withWarningsBeside(rowOf(now.text, n), rowOf(before.text, b), false, clock?.nowMs).findings;
    return { before: left.some((c) => c.finding !== n), now: left.some((c) => c.finding === n) || soonerOverOtherCounts(b, n, clock?.nowMs) };
  } catch (e) {
    console.warn('[Get ready] two rows about one warning could not be compared:', e);
    return { before: true, now: true };
  }
}

/** A rebuild that threw: every row of the last answer stays, each marked as read earlier. */
export function allFromBefore(previous: WorthRaising, clock?: CarryClock): WorthRaising {
  const rows = withOwnIds(placedAgain(previous.rows.filter((r) => !expiredAt(r, clock)).map((r) => carried(r, clock)), clock));
  return { ...previous, rows, changesAtMs: changesAt(previous.changesAtMs, rows, clock) };
}

/**
 * The rows on screen, at the clock, with nothing re-read (CUL-2954, adversarial pass 2). Run
 * when a build commits (it read its clock before its awaits, so a mark can pass while it is
 * out) and when the page's timer fires (before the rebuild, which may never answer). Each
 * intake row is firmed to the floor once due, an expired stood-down line goes, and every
 * row's remaining future mark is named. A firmed row takes the call's place (CUL-3506). Never
 * softer: `intakeSentenceAt` returns the sentence unchanged unless the floor is met. Labels stay
 * as they are: a current row stays current.
 */
export function atTheClock(raised: WorthRaising, clock: CarryClock): WorthRaising {
  let changed = false;
  const timed: WorthRaisingRow[] = [];
  for (const r of raised.rows) {
    if (expiredAt(r, clock)) {
      changed = true;
      continue;
    }
    const text = textAt(r, clock);
    if (text !== r.text) changed = true;
    timed.push(text === r.text ? r : { ...r, text });
  }
  const rows = placedAgain(timed, clock);
  if (rows.some((r, i) => r !== timed[i])) changed = true;
  const changesAtMs = changesAt(raised.changesAtMs, rows, clock, () => true);
  if (!changed && changesAtMs === raised.changesAtMs) return raised;
  return { ...raised, rows, changesAtMs };
}

/**
 * A rebuild that answered: `next`, plus the last answer's SAFETY rows from any read that did
 * not answer this time (the Signal's, the device's eating check, the trial's), marked as read earlier. A
 * read that answered replaces its rows, with nothing or otherwise: an answer is the record.
 * `previous` must be the last answer for the SAME booking and pet; the caller decides that
 * (C-9).
 *
 * SAFETY ROWS ONLY (adversarial pass 2). The point of carrying is that a warning is never
 * withdrawn over a read error. An optional row can be a sentence that reassures (a falling
 * vomiting pair, a stood-down line), and the build withholds those from a cat that is not
 * eating (`withholdFallingVomit`, B-789): carried, one would come back past that rule, over
 * the very decline that withheld it. An optional row that goes missing is named by the gap
 * line, which is the louder side.
 *
 * Carried rows join the new answer's safety rows by the build's own rule, the ask and then the
 * kind (CUL-3506, PM ruling A), above its optional ones: an earlier "call your vet today" is not
 * printed under a current row that asks for less. On a tie what the record says now leads.
 */
export function carryUnanswered(previous: WorthRaising | null, next: WorthRaising, clock?: CarryClock): WorthRaising {
  if (!previous) return next;
  const said = new Set(next.rows.map((r) => r.text));
  const kept = previous.rows.filter((r) => {
    if (!r.isSafety || expiredAt(r, clock)) return false;
    if (r.source === 'trial') return trialRowStays(r, next);
    const unread = (r.source === 'signal' && next.signalUnavailable) || (r.source === 'intake' && next.intakeUnavailable);
    // Both the sentence as it was and as it would be carried: a carried intake row takes its
    // floor's words (CUL-2965), which a new row of the same decline may already say.
    return unread && !said.has(r.text) && !said.has(carried(r, clock).text);
  });
  // One warning is said once. A row the new answer states as current is never taken out for an earlier one.
  const signal = next.rows.filter((r) => r.source === 'signal');
  const stays = kept.filter((r) => r.source !== 'signal' || signal.every((n) => saidOf(r, n, clock).before));
  const over = new Set(signal.filter((n) => n.fromBefore && stays.some((r) => r.source === 'signal' && !saidOf(r, n, clock).now)));
  if (stays.length === 0) return next;
  for (const r of next.rows) if (r.source === 'trial' && heldAlreadySaid(r, next, stays)) over.add(r);
  const carriedRows = vomitingSaidOnce(stays.map((r) => withLatestFindings(withRundownAnswersOf(withoutRundownAnswers(carried(r, clock)), [...over]), next, over, clock?.petName ?? 'your pet')), next);
  return {
    ...next,
    rows: withOwnIds(placedAgain([...next.rows.filter((r) => !over.has(r)), ...carriedRows], clock)),
    changesAtMs: changesAt(next.changesAtMs, carriedRows, clock),
  };
}
