// The ruling sheet (CUL-2878). The two Done-when checks lead: a fixture sitting applies
// cleanly as a dry run of the Linear writes, and a never-list row without an explicit
// choice (or without its confirming tap) is refused. Every check is proven by mutation in
// scripts/rulings/mutants.ts.

import { agreement, alreadyWritten, checkTap, classOf, findBrief, hashOf, parseOptions, planFromFresh, planWrites, rowsFrom, WAITING_LABEL, type IssueRead, type Row, type Tap } from './sheet.ts';
import { briefIdOf, ISSUES, TAPS } from './fixtures/sitting.ts';

const sitting = () => rowsFrom(ISSUES);
const row = (id: string): Row => sitting().rows.find((r) => r.issue === id) as Row;

describe('the Done-when checks', () => {
  it('a fixture sitting applies cleanly: one comment and one label removal per tapped issue', () => {
    const { rows } = sitting();
    const plan = planWrites(rows, TAPS);
    expect(plan.refused).toEqual([]);
    expect(plan.writes.map((w) => w.issue)).toEqual(['CUL-9001', 'CUL-9002', 'CUL-9004']);
    expect(plan.untapped).toEqual(['CUL-9003']);
    for (const w of plan.writes) expect(w.removeLabels).toEqual([WAITING_LABEL]);
    const c = plan.writes[1].comment;
    expect(c).toContain('**Ruled on the ruling sheet**');
    expect(c).toContain('> (b) Let the two label photo doors go ahead again.');
    expect(c).toContain('chosen 2026-11-29T09:01:00Z, confirmed 2026-11-29T09:01:03Z');
    expect(c).toContain('The team recommended (a); this ruling differs.');
    expect(plan.writes[0].comment).toContain("This is the team's recommendation, (a).");
    for (const w of plan.writes) expect(w.comment.endsWith(w.marker)).toBe(true);
  });

  it('a never-list row with no choice is refused, and writes nothing', () => {
    const r = row('CUL-9001');
    expect(r.neverList).toBe(true);
    for (const option of [undefined, null, '']) {
      const t: Tap = { issue: r.issue, option, at: '2026-11-29T09:00:00Z', confirmedAt: '2026-11-29T09:00:04Z', briefId: r.briefId };
      expect(checkTap(r, t)).toEqual({ ok: false, why: 'no option chosen' });
      expect(planWrites([r], [t]).writes).toEqual([]);
    }
  });

  it('a never-list row chosen but not confirmed is refused', () => {
    const r = row('CUL-9002');
    const t: Tap = { issue: r.issue, option: 'a', at: '2026-11-29T09:00:00Z', confirmedAt: null, briefId: r.briefId };
    expect(checkTap(r, t)).toEqual({ ok: false, why: 'a never-list row needs a confirming tap' });
    expect(planWrites([r], [t])).toMatchObject({ writes: [], refused: [{ issue: 'CUL-9002', why: 'a never-list row needs a confirming tap' }] });
  });
});

describe('reading the queue', () => {
  it('keeps single rulings with a brief and leaves design, rounds and unbriefed issues off, each with why', () => {
    const { rows, skipped } = sitting();
    expect(rows.map((r) => r.issue)).toEqual(['CUL-9001', 'CUL-9002', 'CUL-9003', 'CUL-9004']);
    expect(skipped).toEqual([
      { issue: 'CUL-9101', title: expect.any(String), why: 'a design call (Gate: design): needs a mock and a conversation' },
      { issue: 'CUL-9102', title: expect.any(String), why: 'a round of several rulings, not a single ruling' },
      { issue: 'CUL-9103', title: expect.any(String), why: 'no decision brief (Deciding and Options) on the issue' },
    ]);
  });

  it('reads the newest top-level brief, never an older one or a reply', () => {
    expect(findBrief(ISSUES[0])?.id).toBe('c-9001');
    expect(row('CUL-9001').deciding).toMatch(/^whether an ongoing symptom/);
    expect(row('CUL-9001').review).toBe('HOLDS WITH CAVEAT');
    const quoting = { id: 'q', parentId: 'c-9001', createdAt: '2026-11-23T00:00:00Z', body: 'Reviewer quoting it:\n**Deciding:** x\n**Options:**\n- (a) y\n- (b) z' };
    expect(findBrief({ ...ISSUES[0], comments: [...ISSUES[0].comments, quoting] })?.id).toBe('c-9001');
  });

  it('parses options and the one recommendation, stripping the marker', () => {
    const r = row('CUL-9002');
    expect(r.options.map((o) => o.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(r.recommended).toBe('a');
    expect(r.options[0].text).toMatch(/^keep the phone stopping/);
    expect(row('CUL-9003').recommended).toBeNull();
  });

  it('skips a brief with two recommendations, one option, or two rulings', () => {
    const base = { id: 'CUL-9200', title: 'x', labels: [WAITING_LABEL] };
    const two = { ...base, comments: [{ id: 'b', createdAt: '2026-11-01T00:00:00Z', body: '**Deciding:** x\n**Options:**\n- (a) **Recommended:** one\n- (b) **Recommended:** two' }] };
    const one = { ...base, comments: [{ id: 'b', createdAt: '2026-11-01T00:00:00Z', body: '**Deciding:** x\n**Options:**\n- (a) only' }] };
    const pair = { ...base, comments: [{ id: 'b', createdAt: '2026-11-01T00:00:00Z', body: '**Deciding:** x\n**Deciding:** y\n**Options:**\n- (a) one\n- (b) two' }] };
    expect(rowsFrom([two]).skipped[0].why).toBe('more than one option is marked recommended');
    expect(rowsFrom([one]).skipped[0].why).toBe('the brief lists 1 options (2 to 4 read)');
    expect(rowsFrom([pair]).skipped[0].why).toBe('the brief holds 2 rulings, not one');
  });

  it('binds a row to the brief text: an edit in place is a new brief', () => {
    const edited: IssueRead = { ...ISSUES[1], comments: ISSUES[1].comments.map((c) => ({ ...c, body: c.body.replace('(b) Let', '(b) Never let') })) };
    expect(rowsFrom([edited]).rows[0].briefId).not.toBe(row('CUL-9002').briefId);
    expect(row('CUL-9002').briefId).toBe(`c-9002:${hashOf(ISSUES[1].comments[0].body)}`);
    expect(checkTap(rowsFrom([edited]).rows[0], TAPS[1])).toEqual({ ok: false, why: 'the brief changed after the tap; ask again' });
  });

  const one = (opts: string) => rowsFrom([{ id: 'CUL-9300', title: 'x', labels: [WAITING_LABEL], comments: [{ id: 'b', createdAt: '2026-11-01T00:00:00Z', body: `**Deciding:** x\n\n**Options:**\n${opts}\n\n**Consequence:** none.` }] }]);
  it('reads a blank line inside the options list, and skips an option stranded after it ended', () => {
    expect(one('- (a) **Recommended:** one\n\n- (b) two').rows[0].options.map((o) => o.key)).toEqual(['a', 'b']);
    expect(one('- (a) **Recommended:** one\n- (b) two\n\n**Note:** x\n- (c) late').skipped[0].why).toBe('an option sits after the options list ended');
    expect(one('- (a) **Recommended:** a\n- (b) b\n- (c) c\n- (d) d\n- (e) e').skipped[0].why).toBe('the brief lists 5 options (2 to 4 read)');
    // CUL-2697's shape: a later bullet that refers to options already read is not a stray.
    expect(one('- (a) **Recommended:** one\n- (b) two\n\n**Behind it:**\n- (b) and (a) differ.').rows[0].options).toHaveLength(2);
    // CUL-2394's shape: roman sub-points inside an option, and a second ruling after the list.
    expect(one('- (a) **Recommended:** one, when:\n  - (i) x;\n  - (ii) y\n- (b) two').rows[0].options.map((o) => o.key)).toEqual(['a', 'b']);
    expect(one('- (a) **Recommended:** one\n- (b) two\n\n**A second ruling inside (a):** one or two? *Recommended: yes.*').skipped[0].why).toBe('a recommendation sits outside the options list: a second ruling');
  });
  it('skips a second ruling however it is written after the list', () => {
    const why = (tail: string) => one(`- (a) **Recommended:** one\n- (b) two\n\n${tail}`).skipped[0]?.why;
    expect(why('**Second ruling inside (a):** floors too?\n- (a) yes\n- (b) no')).toBe('a recommendation sits outside the options list: a second ruling');
    expect(why('## Then\nRecommended: yes')).toBe('a recommendation sits outside the options list: a second ruling');
    expect(why('**Consequence:** none.\nSecond question: should floors move too?')).toBe('a recommendation sits outside the options list: a second ruling');
  });
  it('reads only column-0 bullets lettered (a) to (d) in order', () => {
    expect(one('- (a) **Recommended:** one\n - (i) sub\n- (b) two').rows[0].options.map((o) => o.key)).toEqual(['a', 'b']);
    expect(one('- (a) **Recommended:** one\n- (c) two').skipped[0].why).toBe('the options are not lettered (a), (b), (c), (d) in order');
  });
  it('counts newer top-level comments after the brief, never a reply or a sheet ruling', () => {
    expect(row('CUL-9001').newer).toBe(0);
    const later = (body: string, parentId: string | null = null) => ({ id: `n${body.length}`, parentId, createdAt: '2026-11-25T00:00:00Z', body });
    const i = { ...ISSUES[0], comments: [...ISSUES[0].comments, later('PM: deferred to CUL-695'), later('a reply', 'c-9001'), later('**Ruled on the ruling sheet** x')] };
    expect(rowsFrom([i]).rows[0].newer).toBe(1);
  });

  it('reads the recommendation in its usual spellings, and skips a brief with none and no conflict named', () => {
    for (const rec of ['**Recommended:**', '**Recommended**:', '**Recommended (team):**', '**recommended** —', 'Recommended:']) {
      expect(one(`- (a) one\n- (b) ${rec} two`).rows[0].recommended).toBe('b');
    }
    expect(one('- (a) one\n- (b) two').skipped[0].why).toBe('no recommendation read, and the brief names no conflict');
  });

  it('an issue off the label never becomes a row', () => {
    expect(rowsFrom([{ ...ISSUES[0], labels: ['Live harm'] }]).rows).toEqual([]);
  });

  it('every queue row is held to two taps unless the kept list reads it otherwise (uncertain counts as kept)', () => {
    for (const r of sitting().rows) expect(r.neverList).toBe(true);
    expect(row('CUL-9001').cls).toBe('clinical');
    expect(row('CUL-9002').cls).toBe('privacy');
  });

  it('classOf prefers a read reason over an uncertain one', () => {
    expect(classOf(['stakes: no files named, so the surface is unread (uncertain counts as kept)', 'stakes: clinical surface'], 'stakes')).toBe('clinical');
    expect(classOf(['stakes: no files named, so the surface is unread (uncertain counts as kept)'], 'stakes')).toBe('unread');
    expect(parseOptions('**Options:**\n- (a) x\n- (b) y\n\n- (c) after a blank line').options).toHaveLength(3);
  });
});

describe('the gate on every tap', () => {
  const r = () => row('CUL-9001');
  const ok: Tap = { issue: 'CUL-9001', option: 'c', at: '2026-11-29T09:00:00Z', confirmedAt: '2026-11-29T09:00:04Z', briefId: briefIdOf('CUL-9001') };

  it('accepts a chosen and confirmed tap', () => expect(checkTap(r(), ok)).toEqual({ ok: true }));
  it('refuses an option the brief does not offer', () => expect(checkTap(r(), { ...ok, option: 'd' }).ok).toBe(false));
  it('refuses a tap on a brief that changed since', () => expect(checkTap(r(), { ...ok, briefId: 'old-brief' })).toEqual({ ok: false, why: 'the brief changed after the tap; ask again' }));
  it('refuses a tap with no readable time', () => expect(checkTap(r(), { ...ok, at: 'yesterday' }).ok).toBe(false));
  it('refuses a confirm older than the choice', () => expect(checkTap(r(), { ...ok, confirmedAt: '2026-11-29T08:59:00Z' })).toEqual({ ok: false, why: 'the confirm is not after the choice' }));
  it('refuses a confirm at the same instant as the choice (one write is not two taps)', () => expect(checkTap(r(), { ...ok, confirmedAt: ok.at }).ok).toBe(false));
  it('fails closed: a row missing its never-list flag, or a stakes row marked one-tap, still needs the confirm', () => {
    const { neverList: _drop, ...bare } = r();
    expect(checkTap(bare as Row, { ...ok, confirmedAt: null }).ok).toBe(false);
    expect(checkTap({ ...r(), neverList: false }, { ...ok, confirmedAt: null }).ok).toBe(false);
    const { neverList: _d2, ...bareScope } = { ...r(), kept: 'scope' as const, cls: 'scope' as const };
    expect(checkTap(bareScope as Row, { ...ok, confirmedAt: null }).ok).toBe(false);
  });
  it('refuses a tap for another issue', () => expect(checkTap(r(), { ...ok, issue: 'CUL-9002' }).ok).toBe(false));

  it('a row off the never-list needs one tap, no confirm', () => {
    const scope: Row = { ...r(), kept: 'scope', cls: 'scope', neverList: false };
    expect(checkTap(scope, { ...ok, confirmedAt: null })).toEqual({ ok: true });
  });

  it('an applied tap is never written twice; two taps for one issue and a tap with no row are refused', () => {
    const { rows } = sitting();
    const plan = planWrites(rows, [{ ...TAPS[0], appliedAt: '2026-11-29T10:00:00Z' }, TAPS[1], TAPS[1], { ...TAPS[2], issue: 'CUL-9999' }, { ...TAPS[2], confirmedAt: null, appliedAt: '2026-11-29T10:00:00Z' }]);
    expect(plan.applied).toEqual(['CUL-9001']);
    expect(plan.writes.map((w) => w.issue)).toEqual(['CUL-9002']);
    expect(plan.refused).toEqual([
      { issue: 'CUL-9002', why: 'two taps for one issue' },
      { issue: 'CUL-9999', why: 'no row on this sitting' },
      { issue: 'CUL-9004', why: 'a never-list row needs a confirming tap' }, // appliedAt never hides a refusal
    ]);
  });

  it('a comment already on the issue is found by its marker, so a rerun never posts it twice', () => {
    const [w] = planWrites(sitting().rows, [TAPS[1]]).writes;
    expect(alreadyWritten([{ body: 'unrelated' }, { body: w.comment }], w)).toBe(true);
    expect(alreadyWritten([{ body: 'unrelated' }], w)).toBe(false);
    const other = planWrites(sitting().rows, [{ ...TAPS[1], option: 'c' }]).writes[0];
    expect(alreadyWritten([{ body: w.comment }], other)).toBe(false);
  });
});

describe('the check against a fresh read, just before a write', () => {
  it('writes when the issue still reads the same', () => {
    expect(planFromFresh(ISSUES, TAPS).writes.map((w) => w.issue)).toEqual(['CUL-9001', 'CUL-9002', 'CUL-9004']);
  });
  it('refuses a tap whose brief was edited, replaced, or whose issue left the label, and one never re-read', () => {
    const edited = ISSUES.map((i) => (i.id === 'CUL-9002' ? { ...i, comments: i.comments.map((c) => ({ ...c, body: c.body + ' ' })) } : i));
    expect(planFromFresh(edited, [TAPS[1]]).refused).toEqual([{ issue: 'CUL-9002', why: 'the brief changed after the tap; ask again' }]);
    const offLabel = ISSUES.map((i) => (i.id === 'CUL-9001' ? { ...i, labels: ['Live harm'] } : i));
    expect(planFromFresh(offLabel, [TAPS[0]]).refused).toEqual([{ issue: 'CUL-9001', why: 'no longer a single ruling: not on the Waiting on PM label' }]);
    expect(planFromFresh([ISSUES[0]], [TAPS[1]]).refused).toEqual([{ issue: 'CUL-9002', why: 'not re-read before the write' }]);
  });
  it('takes the two-tap rule from the fresh read, so a stored row flipped to one tap cannot let an unconfirmed tap through', () => {
    const flipped: Row = { ...row('CUL-9001'), kept: 'scope', cls: 'scope', neverList: false };
    const unconfirmed = { ...TAPS[0], confirmedAt: null };
    expect(planWrites([flipped], [unconfirmed]).writes).toHaveLength(1); // the stored row alone would let it through
    expect(planFromFresh(ISSUES, [unconfirmed]).refused).toEqual([{ issue: 'CUL-9001', why: 'a never-list row needs a confirming tap' }]);
  });
});

describe('agreement by class', () => {
  it('counts each valid tap against its recommendation, per class; a refused tap or a conflict row counts nothing', () => {
    const { rows } = sitting();
    const taps = [...TAPS, { issue: 'CUL-9003', option: 'a', at: '2026-11-29T09:03:00Z', confirmedAt: '2026-11-29T09:03:02Z', briefId: briefIdOf('CUL-9003') }];
    const byCls = Object.fromEntries(agreement(rows, taps).map((a) => [a.cls, a]));
    expect(byCls.clinical).toEqual({ cls: 'clinical', agreed: 2, ruled: 2, rate: 1 }); // CUL-9001 and the widget's refused meal
    expect(byCls.privacy).toEqual({ cls: 'privacy', agreed: 0, ruled: 1, rate: 0 });
    const ruled = agreement(rows, taps).reduce((n, a) => n + a.ruled, 0);
    expect(ruled).toBe(3); // CUL-9003 recommended nothing
    expect(agreement(rows, [{ ...TAPS[0], confirmedAt: null }])).toEqual([]);
  });
});
