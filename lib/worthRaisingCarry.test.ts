import type { WorthRaising, WorthRaisingRow } from './getReady';
import { allFromBefore, carryUnanswered } from './worthRaisingCarry';

const row = (over: Partial<WorthRaisingRow>): WorthRaisingRow => ({
  id: 'signal-0', text: 'Nyx has had vomiting on 4 of the last 7 days.', detail: null, source: 'signal',
  sourceLabel: 'from the Signal', isSafety: true, ...over,
});
const answer = (over: Partial<WorthRaising>): WorthRaising => ({
  rows: [], signalUnavailable: false, intakeUnavailable: false, ...over,
});
const INTAKE = row({ id: 'intake-consecutive_low', text: 'Nyx has eaten less than usual today.', source: 'intake', sourceLabel: 'from the record' });
const COURSE = row({ id: 'course-a', text: 'Cerenia has no end recorded.', source: 'course', sourceLabel: 'from the course', isSafety: false });

describe('carryUnanswered', () => {
  it('a Signal that did not answer this time: its rows stay, marked as read earlier, and lead', () => {
    const out = carryUnanswered(answer({ rows: [row({}), COURSE] }), answer({ rows: [COURSE], signalUnavailable: true }));
    expect(out.rows.map((r) => r.text)).toEqual([row({}).text, COURSE.text]);
    expect(out.rows[0]).toMatchObject({ sourceLabel: 'from the Signal, read earlier', fromBefore: true, isSafety: true });
    expect(out.rows[1].fromBefore).toBeUndefined();
    expect(out.signalUnavailable).toBe(true);
  });

  it('a Signal that ANSWERED with nothing replaces its rows: an answer is the record', () => {
    const next = answer({ rows: [COURSE] });
    expect(carryUnanswered(answer({ rows: [row({})] }), next)).toBe(next);
  });

  it('an eating check that did not answer keeps the device’s decline row', () => {
    const out = carryUnanswered(answer({ rows: [INTAKE] }), answer({ intakeUnavailable: true }));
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

describe('allFromBefore', () => {
  it('marks every row, of every source, and keeps the gap flags', () => {
    const out = allFromBefore(answer({ rows: [row({}), COURSE], intakeUnavailable: true }));
    expect(out.rows.every((r) => r.fromBefore === true && r.sourceLabel.endsWith(', read earlier'))).toBe(true);
    expect(out.intakeUnavailable).toBe(true);
    expect(allFromBefore(out).rows).toEqual(out.rows);
  });
});
