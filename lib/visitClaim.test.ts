// What a saved visit may claim (CUL-2821; spec §4.5 D3 with O1, CV-05.1 and CV-05.7).
//
// The fixture is the spec's one fixture: Nyx's visits on Jul 16, Sep 16 and Nov 14 of 2026.
// Each boundary CV-05.1 names has a test, and each of CV-05.7's attacks on the rule itself
// has one. The writers that enforce it are driven in `lib/visitLinkWrites.test.ts`.

import { claimLine, visitClaim, type ClaimItem, type ClaimVisit } from './visitClaim';

const JUL = 'v-jul-16';
const SEP = 'v-sep-16';
const NOV = 'v-nov-14';

const VISITS: ClaimVisit[] = [
  { id: JUL, day: '2026-07-16', deleted: false },
  { id: SEP, day: '2026-09-16', deleted: false },
  { id: NOV, day: '2026-11-14', deleted: false },
];

function item(over: Partial<ClaimItem> = {}): ClaimItem {
  return { kind: 'course', id: 'm-1', startedOn: '2026-09-16', endedOn: null, active: true, vetVisitId: null, ...over };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
const line = (i: ClaimItem, visitId: string, visits = VISITS) => {
  const day = visits.find((v) => v.id === visitId)?.day ?? '';
  return claimLine(visitClaim(i, visitId, visits), day, fmt);
};

describe('the boundaries CV-05.1 names', () => {
  it('started on the visit day: allowed', () => {
    const v = visitClaim(item({ startedOn: '2026-09-16' }), SEP, VISITS);
    expect(v).toEqual({ allowed: true, how: 'started_on_or_after', startedOn: '2026-09-16' });
    expect(line(item({ startedOn: '2026-09-16' }), SEP)).toBe('Started Sep 16, the day of this visit');
  });

  it('began before the visit and still running on it: allowed (O1)', () => {
    const zyrtec = item({ startedOn: '2026-08-30' });
    expect(visitClaim(zyrtec, SEP, VISITS)).toMatchObject({ allowed: true, how: 'running_on' });
    expect(line(zyrtec, SEP)).toBe('Started Aug 30 · running on Sep 16');
  });

  it('began before the visit and ended ON its day: it was running on it', () => {
    expect(visitClaim(item({ startedOn: '2026-08-30', endedOn: '2026-09-16', active: false }), SEP, VISITS).allowed).toBe(true);
  });

  it('ended the day before the visit: refused, with the reason', () => {
    const ended = item({ startedOn: '2026-08-30', endedOn: '2026-09-15', active: false });
    expect(visitClaim(ended, SEP, VISITS)).toEqual({ allowed: false, reason: 'ended_before', startedOn: '2026-08-30' });
    expect(line(ended, SEP)).toBe('Started Aug 30, ended before this visit');
  });

  it('started on the NEXT visit’s day: refused (it must begin before that day)', () => {
    const onNext = item({ startedOn: '2026-11-14' });
    expect(visitClaim(onNext, SEP, VISITS)).toEqual({
      allowed: false, reason: 'started_after_visit', startedOn: '2026-11-14', afterDay: '2026-11-14',
    });
    expect(line(onNext, SEP)).toBe('Started Nov 14, the day of the Nov 14 visit');
    // The same course is the Nov 14 visit's to claim.
    expect(visitClaim(onNext, NOV, VISITS).allowed).toBe(true);
  });

  it('started the day before the next visit: still this visit’s', () => {
    expect(visitClaim(item({ startedOn: '2026-11-13' }), SEP, VISITS).allowed).toBe(true);
  });

  it('on another live visit: refused, naming that visit', () => {
    const motozol = item({ startedOn: '2026-07-16', vetVisitId: JUL });
    expect(visitClaim(motozol, SEP, VISITS)).toEqual({ allowed: false, reason: 'on_other_visit', otherDay: '2026-07-16' });
    expect(line(motozol, SEP)).toBe('On the Jul 16 visit');
  });
});

describe('an old visit cannot claim a newer prescription (R3’s protection, CV-05.7)', () => {
  const cerenia = item({ startedOn: '2026-11-20' });

  it('Sep 16 cannot claim a course that began after the Nov 14 visit', () => {
    expect(visitClaim(cerenia, SEP, VISITS)).toMatchObject({ allowed: false, reason: 'started_after_visit', afterDay: '2026-11-14' });
    expect(line(cerenia, SEP)).toBe('Started Nov 20, after the Nov 14 visit');
  });

  it('an AUGUST visit cannot either, and the reason names the latest visit before the start', () => {
    const AUG = 'v-aug-10';
    const visits = [...VISITS, { id: AUG, day: '2026-08-10', deleted: false }];
    expect(visitClaim(cerenia, AUG, visits)).toEqual({
      allowed: false, reason: 'started_after_visit', startedOn: '2026-11-20', afterDay: '2026-11-14',
    });
    // Only the Nov 14 visit may claim it.
    expect(visits.filter((v) => visitClaim(cerenia, v.id, visits).allowed).map((v) => v.id)).toEqual([NOV]);
  });

  it('a phone call counts as a visit in between: every live contact bounds', () => {
    // The list carries no channel on purpose. A call on Oct 1 that started a course on
    // Oct 2 is the call's, not the Sep 16 clinic visit's.
    const visits = [...VISITS, { id: 'call-oct-1', day: '2026-10-01', deleted: false }];
    expect(visitClaim(item({ startedOn: '2026-10-02' }), SEP, visits)).toMatchObject({ allowed: false, afterDay: '2026-10-01' });
  });

  it('a DELETED later visit bounds nothing', () => {
    const visits = VISITS.map((v) => (v.id === NOV ? { ...v, deleted: true } : v));
    expect(visitClaim(cerenia, SEP, visits).allowed).toBe(true);
  });

  it('two visits on one day: a start that day is eligible for both', () => {
    const visits = [...VISITS, { id: 'call-sep-16', day: '2026-09-16', deleted: false }];
    const pred = item({ startedOn: '2026-09-16' });
    expect(visitClaim(pred, SEP, visits).allowed).toBe(true);
    expect(visitClaim(pred, 'call-sep-16', visits).allowed).toBe(true);
  });
});

describe('tied to no other LIVE visit', () => {
  it('a link to a deleted visit is no tie', () => {
    const visits = VISITS.map((v) => (v.id === JUL ? { ...v, deleted: true } : v));
    expect(visitClaim(item({ startedOn: '2026-09-16', vetVisitId: JUL }), SEP, visits).allowed).toBe(true);
  });

  it('a link to a visit this phone does not hold is refused, never overwritten', () => {
    const elsewhere = item({ vetVisitId: 'v-not-hydrated' });
    expect(visitClaim(elsewhere, SEP, VISITS)).toEqual({ allowed: false, reason: 'on_unknown_visit' });
    expect(line(elsewhere, SEP)).toBe('On another visit');
  });

  it('already on this visit is allowed (the writer then writes nothing)', () => {
    expect(visitClaim(item({ vetVisitId: SEP }), SEP, VISITS).allowed).toBe(true);
  });

  it('a move ignores the link it is moving from, and no other', () => {
    const onSep = item({ startedOn: '2026-08-30', vetVisitId: SEP });
    expect(visitClaim(onSep, NOV, VISITS).allowed).toBe(false);
    expect(visitClaim(onSep, NOV, VISITS, { ignoreLinkTo: SEP }).allowed).toBe(true);
    expect(visitClaim(onSep, NOV, VISITS, { ignoreLinkTo: JUL }).allowed).toBe(false);
    // The move is still judged by the dates: Jul 16 is before the start, and the next
    // visit (Sep 16) is after it, so Jul 16 could claim it. Aug 30 is not before Sep 16's
    // day for a visit two back, so nothing earlier than Jul 16 could.
    expect(visitClaim(onSep, JUL, VISITS, { ignoreLinkTo: SEP }).allowed).toBe(true);
  });
});

describe('what the record cannot show is refused', () => {
  it('no readable start', () => {
    expect(visitClaim(item({ startedOn: null }), SEP, VISITS)).toEqual({ allowed: false, reason: 'start_unreadable' });
    expect(visitClaim(item({ startedOn: 'soon' }), SEP, VISITS)).toEqual({ allowed: false, reason: 'start_unreadable' });
  });

  it('ended, began before the visit, and no end date: not shown to have been running', () => {
    const undated = item({ startedOn: '2026-08-30', endedOn: null, active: false });
    expect(visitClaim(undated, SEP, VISITS)).toEqual({ allowed: false, reason: 'ended_undated', startedOn: '2026-08-30' });
    expect(line(undated, SEP)).toBe('Started Aug 30, ended with no date on record');
  });

  it('an ended item that began on or after the visit needs no end date', () => {
    expect(visitClaim(item({ startedOn: '2026-09-20', endedOn: null, active: false }), SEP, VISITS).allowed).toBe(true);
  });

  it('a visit that is missing or deleted claims nothing', () => {
    expect(visitClaim(item(), 'v-nowhere', VISITS)).toEqual({ allowed: false, reason: 'visit_gone' });
    const visits = VISITS.map((v) => (v.id === SEP ? { ...v, deleted: true } : v));
    expect(visitClaim(item(), SEP, visits)).toEqual({ allowed: false, reason: 'visit_gone' });
  });
});

describe('the fixture’s trial (began Aug 4, ended Oct 18)', () => {
  const trial = item({ kind: 'trial', id: 't-rc', startedOn: '2026-08-04', endedOn: '2026-10-18', active: false });

  it('may attach to Sep 16, which it was running on, and not to Nov 14, which it had ended before', () => {
    expect(visitClaim(trial, SEP, VISITS)).toMatchObject({ allowed: true, how: 'running_on' });
    expect(visitClaim(trial, NOV, VISITS).allowed).toBe(false);
    expect(line(trial, NOV)).toBe('Started Aug 4, ended before this visit');
  });

  it('Jul 16 may claim it too: it began after that visit and before the next', () => {
    // Both are honest claims (it began after one visit and was running on the next), and
    // the owner picks. The link is one column, so it is only ever one of them.
    expect(visitClaim(trial, JUL, VISITS)).toMatchObject({ allowed: true, how: 'started_on_or_after' });
  });
});
