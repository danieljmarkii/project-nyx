// The carry places rows by the build's own rule, so the build's imports come with it.
jest.mock('./supabase', () => ({ supabase: {} }));

import type { WorthRaising, WorthRaisingRow } from './getReady';
import { allFromBefore, atTheClock, carryUnanswered } from './worthRaisingCarry';

const row = (over: Partial<WorthRaisingRow>): WorthRaisingRow => ({
  id: 'signal-0', text: 'Nyx has had vomiting on 4 of the last 7 days.', detail: null, source: 'signal',
  sourceLabel: 'from the Signal', isSafety: true, ...over,
});
const answer = (over: Partial<WorthRaising>): WorthRaising => ({
  rows: [], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: false, ...over,
});
const INTAKE = row({ id: 'intake-consecutive_low', text: 'Nyx has eaten less than usual today.', source: 'intake', sourceLabel: 'from the record' });
const COURSE = row({ id: 'course-a', text: 'Cerenia has no end recorded.', source: 'course', sourceLabel: 'from the course', isSafety: false });

describe('carryUnanswered', () => {
  it('a Signal that did not answer this time: its safety rows stay, marked as read earlier, above the optional rows', () => {
    const out = carryUnanswered(answer({ rows: [row({}), COURSE] }), answer({ rows: [COURSE], signalUnavailable: true }));
    expect(out.rows.map((r) => r.text)).toEqual([row({}).text, COURSE.text]);
    expect(out.rows[0]).toMatchObject({ sourceLabel: 'from the Signal, read earlier', fromBefore: true, isSafety: true });
    expect(out.rows[1].fromBefore).toBeUndefined();
    expect(out.signalUnavailable).toBe(true);
  });

  // Adversarial pass 2: the fall was read online over an eating cat; on the return the Signal
  // is unread and the device now holds a decline, which withholds the fall from a fresh build.
  it('a sentence that may reassure is never carried: the falling pair does not come back over a decline', () => {
    const FALL = row({ id: 'signal-1', text: 'Vomiting 0 · was 20', isSafety: false });
    const STOOD_DOWN = row({ id: 'signal-2', text: 'The vomiting concern has eased.', isSafety: false });
    const out = carryUnanswered(
      answer({ rows: [FALL, STOOD_DOWN, COURSE] }),
      answer({ rows: [INTAKE, COURSE], signalUnavailable: true }),
    );
    expect(out.rows).toEqual([INTAKE, COURSE]);
    // And with the eating check unanswered instead.
    const unread = carryUnanswered(answer({ rows: [FALL] }), answer({ signalUnavailable: true, intakeUnavailable: true, trialUnavailable: false }));
    expect(unread.rows).toEqual([]);
  });

  it('what the record says now leads: a carried row sits under the new answer’s own safety rows', () => {
    const out = carryUnanswered(
      answer({ rows: [row({})] }),
      answer({ rows: [INTAKE, COURSE], signalUnavailable: true }),
    );
    expect(out.rows.map((r) => r.text)).toEqual([INTAKE.text, row({}).text, COURSE.text]);
  });

  it('a Signal that ANSWERED with nothing replaces its rows: an answer is the record', () => {
    const next = answer({ rows: [COURSE] });
    expect(carryUnanswered(answer({ rows: [row({})] }), next)).toBe(next);
  });

  it('an eating check that did not answer keeps the device’s decline row', () => {
    const out = carryUnanswered(answer({ rows: [INTAKE] }), answer({ intakeUnavailable: true, trialUnavailable: false }));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ text: INTAKE.text, sourceLabel: 'from the record, read earlier' });
  });

  it('only the read that failed carries: a Signal gap never keeps an old device row the check has since answered', () => {
    const out = carryUnanswered(answer({ rows: [row({}), INTAKE] }), answer({ signalUnavailable: true }));
    expect(out.rows.map((r) => r.source)).toEqual(['signal']);
  });

  it('a sentence the new answer already states is not said twice', () => {
    const fresh = row({ id: 'intake-x', source: 'intake', sourceLabel: 'from the record' });
    const out = carryUnanswered(answer({ rows: [row({})] }), answer({ rows: [fresh], signalUnavailable: true }));
    expect(out.rows).toEqual([fresh]);
  });

  it('a second failed rebuild carries the same rows again, marked once', () => {
    const first = carryUnanswered(answer({ rows: [row({})] }), answer({ signalUnavailable: true }));
    const second = carryUnanswered(first, answer({ signalUnavailable: true }));
    expect(second.rows).toEqual(first.rows);
    expect(second.rows[0].sourceLabel).toBe('from the Signal, read earlier');
  });

  it('no earlier answer: the new one as built', () => {
    const next = answer({ signalUnavailable: true });
    expect(carryUnanswered(null, next)).toBe(next);
  });
});

// CUL-3545: the trial's row, whose text is only its title, past a trial that could not be read.
describe('carryUnanswered: the trial’s safety row (CUL-3545)', () => {
  const trial = (lines: string[], over: Partial<WorthRaisingRow> = {}) =>
    row({
      id: 'trial', text: 'Rabbit trial · day 10 of 56', source: 'trial', sourceLabel: 'from the trial', isSafety: lines.length > 0, trialId: 't1',
      recheck: {
        title: 'Rabbit trial · day 10 of 56', subline: null, isSafety: lines.length > 0, ask: lines.length > 0 ? 'call' : null,
        questions: [{ key: 'eating', question: 'Is Nyx eating the trial diet?', doseList: null, answers: lines.map((text) => ({ text, label: null, role: 'flag' as const })) }],
      },
      ...over,
    });
  const unread = (rows: WorthRaisingRow[]) => answer({ rows, trialUnavailable: true });

  it('is asked of its safety lines, never its title: kept beside a row that lacks one, not beside one that says them all', () => {
    const before = answer({ rows: [trial(['REFUSED', 'CALL'])] });
    const sources = (w: WorthRaising) => carryUnanswered(before, w).rows.map((r) => r.sourceLabel);
    expect(sources(unread([trial([])]))).toEqual(['from the trial, read earlier', 'from the trial']);
    expect(sources(unread([trial(['CALL'])]))).toEqual(['from the trial', 'from the trial, read earlier']);
    expect(sources(unread([trial(['REFUSED', 'CALL'])]))).toEqual(['from the trial']);
  });

  it('rows carried from two failed rebuilds never share an id', () => {
    const first = carryUnanswered(answer({ rows: [trial(['REFUSED', 'CALL'])] }), unread([trial(['ATE LESS', 'CALL'])]));
    const second = carryUnanswered(first, unread([]));
    expect(second.rows).toHaveLength(2);
    expect(new Set(second.rows.map((r) => r.id)).size).toBe(2);
    // Nor when the second one threw: a shared key left the old row drawn after an answer.
    const threw = allFromBefore(first);
    expect(new Set(threw.rows.map((r) => r.id)).size).toBe(2);
    expect(allFromBefore(threw).rows).toEqual(threw.rows);
  });

  it('a Signal or eating gap never carries it: only the trial’s own', () => {
    const out = carryUnanswered(answer({ rows: [trial(['CALL'])] }), answer({ signalUnavailable: true, intakeUnavailable: true }));
    expect(out.rows).toEqual([]);
  });
});

describe('allFromBefore', () => {
  it('marks every row, of every source, and keeps the gap flags', () => {
    const out = allFromBefore(answer({ rows: [row({}), COURSE], intakeUnavailable: true, trialUnavailable: false }));
    expect(out.rows.every((r) => r.fromBefore === true && r.sourceLabel.endsWith(', read earlier'))).toBe(true);
    expect(out.intakeUnavailable).toBe(true);
    expect(allFromBefore(out).rows).toEqual(out.rows);
  });
});

// CUL-2954 (adversarial pass 1, ADV-A): a carried row is re-timed on the clock, only firmer.
describe('a carried Signal row on the clock (CUL-2954)', () => {
  const HOUR = 3_600_000;
  const NOW = new Date(2026, 11, 2, 8, 0, 0).getTime();
  const SOFT = 'Nyx has eaten less than usual today — a word with your vet if it carries on.';
  const soft = (lastGoodMealMs: number) =>
    row({
      text: SOFT,
      finding: {
        type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat',
        daysBelowBaseline: 1, refusedFoodLabel: null, allRefused: false, noGoodMeal24h: false,
        lastGoodMealIso: new Date(lastGoodMealMs).toISOString(),
      } as unknown as WorthRaisingRow['finding'],
    });
  const clock = (nowMs: number) => ({ petName: 'Nyx', nowMs });

  it('before the mark it stays as built, and names the mark as the next change', () => {
    const r = soft(NOW - 20 * HOUR);
    const out = carryUnanswered(answer({ rows: [r] }), answer({ signalUnavailable: true }), clock(NOW));
    expect(out.rows[0].text).toBe(SOFT);
    expect(out.changesAtMs).toBe(NOW + 4 * HOUR);
  });

  it('past the mark, unread, it says the floor ask, still marked as read earlier', () => {
    const r = soft(NOW - 25 * HOUR);
    const out = carryUnanswered(answer({ rows: [r] }), answer({ signalUnavailable: true }), clock(NOW));
    expect(out.rows[0].text).toMatch(/call your vet today\.$/);
    expect(out.rows[0].fromBefore).toBe(true);
    // A row carried twice is re-timed again, on the later clock.
    const first = carryUnanswered(answer({ rows: [soft(NOW - 20 * HOUR)] }), answer({ signalUnavailable: true }), clock(NOW));
    const second = carryUnanswered(first, answer({ signalUnavailable: true }), clock(NOW + 5 * HOUR));
    expect(second.rows[0].text).toMatch(/call your vet today\.$/);
  });

  it('a build that threw re-times the same way; a row with no finding is never rewritten', () => {
    const out = allFromBefore(answer({ rows: [soft(NOW - 25 * HOUR), row({})] }), clock(NOW));
    expect(out.rows[0].text).toMatch(/call your vet today\.$/);
    expect(out.rows[1].text).toBe('Nyx has had vomiting on 4 of the last 7 days.');
  });
});

// CUL-2954 (adversarial pass 2): the rows on screen put to the clock, nothing re-read.
describe('atTheClock (CUL-2954)', () => {
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  const NOW = new Date(2026, 11, 2, 8, 0, 0).getTime();
  const SOFT = 'Nyx has eaten less than usual today — a word with your vet if it carries on.';
  const intake = (lastGoodMealMs: number) =>
    row({
      text: SOFT,
      finding: {
        type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat',
        daysBelowBaseline: 1, refusedFoodLabel: null, allRefused: false, noGoodMeal24h: false,
        lastGoodMealIso: new Date(lastGoodMealMs).toISOString(),
      } as unknown as WorthRaisingRow['finding'],
    });
  const stoodDown = (mintedMs: number) =>
    row({
      id: 'signal-1', text: 'No vomiting logged for Nyx since Tuesday.', isSafety: false,
      finding: { type: 'stood_down', stoodDownAt: new Date(mintedMs).toISOString() } as unknown as WorthRaisingRow['finding'],
    });
  const clock = (nowMs: number) => ({ petName: 'Nyx', nowMs });

  it('firms a due intake row in place, labels untouched, and returns the same object when nothing moves', () => {
    const before = answer({ rows: [intake(NOW - 20 * HOUR)] });
    const early = atTheClock(before, clock(NOW));
    expect(early.rows[0].text).toBe(SOFT);
    expect(early.changesAtMs).toBe(NOW + 4 * HOUR);
    expect(atTheClock(early, clock(NOW))).toBe(early);
    const late = atTheClock(early, clock(NOW + 4 * HOUR));
    expect(late.rows[0].text).toMatch(/call your vet today\.$/);
    expect(late.rows[0].sourceLabel).toBe('from the Signal');
    expect(late.rows[0].fromBefore).toBeUndefined();
  });

  it('drops a stood-down line past its TTL, here and when carried', () => {
    const fresh = stoodDown(NOW - DAY);
    const stale = stoodDown(NOW - 8 * DAY);
    expect(atTheClock(answer({ rows: [fresh] }), clock(NOW)).rows).toHaveLength(1);
    expect(atTheClock(answer({ rows: [stale] }), clock(NOW)).rows).toHaveLength(0);
    expect(allFromBefore(answer({ rows: [stale, row({})] }), clock(NOW)).rows.map((r) => r.id)).toEqual(['before-signal-0']);
  });
});

// CUL-3506: a row whose words firm to the call takes the call's place, by the build's own rule.
describe('a re-timed row is placed again: the ask, then the kind (CUL-3506)', () => {
  const HOUR = 3_600_000;
  const NOW = new Date(2026, 11, 2, 8, 0, 0).getTime();
  const LATER = NOW + 5 * HOUR;
  const signal = (id: string, text: string, finding: object, over: Partial<WorthRaisingRow> = {}) =>
    row({ id, text, finding: { priorityClass: 'safety', ...finding } as unknown as WorthRaisingRow['finding'], ...over });
  const PHOTO = signal('signal-p', 'PHOTO.', { type: 'incident_red_flag', incidentType: 'vomit', flags: ['blood'] });
  const BURDEN = signal('signal-b', 'BURDEN.', { type: 'symptom_burden', tier: 'today' });
  const BOOKS = signal('signal-s', 'BOOKS.', { type: 'symptom_burden', tier: 'soon' });
  /** Reaches the 24 hours between NOW and LATER. */
  const CAT = signal('signal-c', 'CAT eats less.', {
    type: 'intake_decline', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, refusedFoodLabel: null,
    allRefused: false, noGoodMeal24h: false, lastGoodMealIso: new Date(NOW - 20 * HOUR).toISOString(),
  });
  const device = (urgency: number, over: Partial<WorthRaisingRow> = {}) =>
    row({ id: 'intake-consecutive_low', text: 'DEVICE.', source: 'intake', sourceLabel: 'from the record', devicePlace: { urgency, trigger: 2 }, ...over });
  const TRIAL = row({ id: 'trial', text: 'TRIAL.', source: 'trial', sourceLabel: 'from the trial' });
  const clock = (nowMs: number) => ({ petName: 'CAT', nowMs });
  const order = (w: WorthRaising) => w.rows.map((r) => r.text.split(/[ .]/)[0]);
  const page = answer({ rows: [PHOTO, BURDEN, CAT, BOOKS, TRIAL, COURSE] });
  const FIRMED = ['PHOTO', 'CAT', 'BURDEN', 'TRIAL', 'BOOKS', 'Cerenia'];

  it('atTheClock: the cat keeps her place before the mark and leads the burden card after it', () => {
    expect(order(atTheClock(page, clock(NOW)))).toEqual(['PHOTO', 'BURDEN', 'CAT', 'TRIAL', 'BOOKS', 'Cerenia']);
    const late = atTheClock(page, clock(LATER));
    expect(late.rows[1].text).toMatch(/call your vet today\.$/);
    expect(order(late)).toEqual(FIRMED);
    expect(atTheClock(late, clock(LATER))).toBe(late);
  });

  it('allFromBefore: the same place when the build threw, and no row goes', () => {
    expect(order(allFromBefore(page, clock(LATER)))).toEqual(FIRMED);
  });

  it('carryUnanswered: the same place when the Signal did not answer', () => {
    const out = carryUnanswered(page, answer({ rows: [TRIAL, COURSE], signalUnavailable: true }), clock(LATER));
    expect(order(out)).toEqual(['PHOTO', 'CAT', 'BURDEN', 'TRIAL', 'BOOKS', 'Cerenia']);
    expect(atTheClock(out, clock(LATER)).rows).toEqual(out.rows);
  });

  it('a call read earlier is not printed under a current row that asks for less', () => {
    const out = carryUnanswered(page, answer({ rows: [device(1)], signalUnavailable: true }), clock(LATER));
    expect(order(out)).toEqual(['PHOTO', 'CAT', 'BURDEN', 'DEVICE', 'BOOKS']);
  });

  // Adversarial pass 1: the trial's refusal row asks for a call today, and a rebuild that lost the
  // Signal put a carried card that only books above it.
  it('a current trial row is never lowered under a carried row that asks for less', () => {
    const next = answer({ rows: [TRIAL, COURSE], signalUnavailable: true });
    const quieted = signal('signal-q', 'QUIETED.', { type: 'symptom_chronicity', tier: 'firm', careState: { state: 'with_vet' } });
    const first = carryUnanswered(answer({ rows: [PHOTO, BOOKS, quieted, TRIAL] }), next, clock(NOW));
    const want = ['PHOTO', 'TRIAL', 'BOOKS', 'QUIETED', 'Cerenia'];
    expect(order(first)).toEqual(want);
    // And it stays there: the next tick, the next unanswered rebuild, and one that throws.
    expect(order(atTheClock(first, clock(LATER)))).toEqual(want);
    expect(order(carryUnanswered(first, next, clock(LATER)))).toEqual(want);
    expect(order(allFromBefore(first, clock(LATER)))).toEqual(want);
  });

  // CUL-3515: a row whose finding cannot be read is placed as a call, so the trial stays under it.
  it('the trial row follows a carried row with no finding to read, and a dog’s goes under a card that books', () => {
    const unread = row({ id: 'signal-u', text: 'UNREAD.' });
    const dogs = { ...TRIAL, recheck: { title: 'TRIAL.', subline: null, questions: [], isSafety: true, ask: 'asks' as const } };
    const carry = (trial: WorthRaisingRow) =>
      carryUnanswered(answer({ rows: [unread, BOOKS] }), answer({ rows: [trial], signalUnavailable: true }), clock(NOW));
    expect(order(carry(TRIAL))).toEqual(['UNREAD', 'TRIAL', 'BOOKS']);
    expect(order(carry(dogs))).toEqual(['UNREAD', 'BOOKS', 'TRIAL']);
    for (const t of [TRIAL, dogs]) {
      const out = carry(t);
      expect(order(atTheClock({ ...out, rows: [...out.rows].reverse() }, clock(LATER)))).toEqual(order(out));
    }
  });

  it('two device rows on a tie: the current one leads', () => {
    const old = device(0, { id: 'intake-old', text: 'OLD.' });
    const out = carryUnanswered(answer({ rows: [old] }), answer({ rows: [device(0)], intakeUnavailable: true, trialUnavailable: false }), clock(NOW));
    expect(order(out)).toEqual(['DEVICE', 'OLD']);
    // Whatever order they stand in when they are placed.
    expect(order(atTheClock({ ...out, rows: [...out.rows].reverse() }, clock(NOW)))).toEqual(['DEVICE', 'OLD']);
  });

  it('on a tie the current row leads the one read earlier', () => {
    const out = carryUnanswered(answer({ rows: [CAT] }), answer({ rows: [device(0)], signalUnavailable: true }), clock(LATER));
    expect(order(out)).toEqual(['DEVICE', 'CAT']);
    expect(order(atTheClock(out, clock(LATER)))).toEqual(['DEVICE', 'CAT']);
  });

  it('a device row carried with the floor’s words takes the call’s place over a current burden card', () => {
    const soft = device(1, { floorIfUnread: 'DEVICE. Call your vet today.' });
    expect(order(carryUnanswered(answer({ rows: [BURDEN, soft] }), answer({ rows: [PHOTO, BURDEN, BOOKS], intakeUnavailable: true, trialUnavailable: false }), clock(NOW))))
      .toEqual(['PHOTO', 'DEVICE', 'BURDEN', 'BOOKS']);
    // A dog's row has no floor to take: it stays under the call.
    expect(order(carryUnanswered(answer({ rows: [device(1)] }), answer({ rows: [BURDEN, BOOKS], intakeUnavailable: true, trialUnavailable: false }), clock(NOW))))
      .toEqual(['BURDEN', 'DEVICE', 'BOOKS']);
  });
});

// CUL-3560: a build can now bring the shared row's warnings itself, so the carry meets them.
describe('one warning, carried and brought by the new build', () => {
  const NOW = Date.now();
  const clock = { petName: 'Nyx', nowMs: NOW };
  const low = (over: object = {}) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: new Date(NOW - 3 * 3_600_000).toISOString(), ...over }) as never;
  const photo = (iso: string) => ({ type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: iso, flaggedIncidentCount: 1 }) as never;
  const burden = (tier: string, count: number) => ({ type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count, days: 4, runDays: 3, tier, windowDays: 7 }) as never;
  const EARLIER = { sourceLabel: 'from the Signal, read earlier', fromBefore: true };
  const after = (before: WorthRaisingRow, now: WorthRaisingRow) =>
    carryUnanswered(answer({ rows: [before] }), answer({ rows: [now], signalUnavailable: true }), clock).rows.map((r) => r.text);

  it('the call the eating check added is never the one dropped', () => {
    const called = 'Nyx has eaten less than usual. Call your vet today.';
    expect(after(row({ text: called, finding: low() }), row({ text: 'Nyx has eaten less than usual.', finding: low(), ...EARLIER }))).toEqual([called]);
    expect(after(row({ text: called, finding: low() }), row({ text: 'Two days now.', finding: low({ daysBelowBaseline: 2 }), ...EARLIER }))).toEqual([called, 'Two days now.']);
    expect(after(row({ text: called, finding: low() }), row({ text: 'Nyx has eaten less than usual.', finding: low() }))).toEqual(expect.arrayContaining([called, 'Nyx has eaten less than usual.']));
  });

  it('one refusal whose own clock makes the call is said once, by the row that asks for it', () => {
    const refused = (hours: number) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel: 'Salmon', lastGoodMealIso: new Date(NOW - hours * 3_600_000).toISOString() }) as never;
    const out = after(row({ text: 'was', finding: refused(30) }), row({ text: 'now', finding: refused(3), ...EARLIER }));
    expect(out).toEqual([expect.stringContaining('call your vet today')]);
  });

  it('a newer, higher count is not dropped for an older card that asks sooner: both stand', () => {
    const vomited = (episodeCount: number, hours: number) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_then_vomited', species: 'cat', refusedFoodLabel: null, refusedThenVomited: { episodeCount, dayCount: 2 }, lastGoodMealIso: new Date(NOW - hours * 3_600_000).toISOString() }) as never;
    expect(after(row({ text: '3 times', finding: vomited(3, 30) }), row({ text: '6 times', finding: vomited(6, 3), ...EARLIER }))).toEqual(expect.arrayContaining(['6 times']));
    expect(after(row({ text: '3 times', finding: vomited(3, 30) }), row({ text: '6 times', finding: vomited(6, 3), ...EARLIER }))).toHaveLength(2);
    expect(after(row({ text: 'today, 5', finding: burden('today', 5) }), row({ text: 'soon, 9', finding: burden('soon', 9), ...EARLIER }))).toEqual(['today, 5', 'soon, 9']);
  });

  it('the one that asks sooner stays, whichever it is', () => {
    expect(after(row({ text: 'today', finding: burden('today', 5) }), row({ text: 'soon', finding: burden('soon', 5), ...EARLIER }))).toEqual(['today']);
    expect(after(row({ text: 'soon', finding: burden('soon', 5) }), row({ text: 'today', finding: burden('today', 5), ...EARLIER }))).toEqual(['today']);
  });

  it('a row stated as current is never taken out for an earlier one', () => {
    expect(after(row({ text: 'earlier', finding: burden('today', 9) }), row({ text: 'current', finding: burden('soon', 4) }))).toEqual(expect.arrayContaining(['earlier', 'current']));
  });

  it('an earlier food whose clock makes the call does not take a second food out (CUL-3606)', () => {
    const refused = (food: string, hours: number) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel: food, lastGoodMealIso: new Date(NOW - hours * 3_600_000).toISOString() }) as never;
    expect(after(row({ text: 'Salmon', finding: refused('Salmon', 30) }), row({ text: 'Chicken', finding: refused('Chicken', 3), ...EARLIER }))).toHaveLength(2);
  });

  it('a second food refused is a second fact, whichever build says it as current', () => {
    const refused = (food: string | null) => ({ type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel: food, lastGoodMealIso: new Date(NOW - 3 * 3_600_000).toISOString() }) as never;
    for (const mark of [{}, EARLIER]) {
      expect(after(row({ text: 'Salmon', finding: refused('Salmon') }), row({ text: 'Chicken', finding: refused('Chicken'), ...mark }))).toHaveLength(2);
      expect(after(row({ text: 'was', finding: refused('Salmon') }), row({ text: 'now', finding: { ...(refused('salmon ') as object), daysBelowBaseline: 3 } as never, ...mark }))).toHaveLength(1);
      expect(after(row({ text: 'Salmon', finding: refused('Salmon') }), row({ text: 'a food', finding: refused(null), ...mark }))).toHaveLength(2);
      expect(after(row({ text: 'refused', finding: low({ allRefused: true }) }), row({ text: 'less', finding: low(), ...mark }))).toHaveLength(2);
    }
  });

  it('two photos of one sign are two rows, and two signs never stand for each other', () => {
    expect(after(row({ text: 'photo A', finding: photo('2026-01-02T00:00:00Z') }), row({ text: 'photo B', finding: { ...(photo('2026-01-01T00:00:00Z') as object), flags: ['foreign_material'] } as never, ...EARLIER }))).toHaveLength(2);
    expect(after(row({ text: 'eating', finding: low() }), row({ text: 'vomiting', finding: burden('soon', 5), ...EARLIER }))).toHaveLength(2);
  });
});
