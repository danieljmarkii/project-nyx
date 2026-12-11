import { medicineNameKey } from './medicineName';
import { claimLine } from './visitClaim';
import { anyActionLeft, proposalRows, type ProposalCourse, type ProposalInput, type ProposalTrial } from './visitProposals';
import { decodeProposals, decodeResponse, type SummaryLine, type SummaryProposal } from './visitSummaryModel';

const VISIT = 'visit-sep16';
const visits = [
  { id: VISIT, day: '2026-09-16', deleted: false },
  { id: 'visit-nov14', day: '2026-11-14', deleted: false },
];

const proposal = (name: string, quote = `Start ${name}.`): SummaryProposal => ({
  kind: 'medicine',
  name,
  quote,
  pointer: { source: 'notes', start: 0, end: quote.length },
});

const course = (over: Partial<ProposalCourse> & { id: string; names: (string | null)[] }): ProposalCourse => ({
  kind: 'course',
  startedOn: '2026-09-17',
  endedOn: null,
  active: true,
  vetVisitId: null,
  visitOrigin: null,
  ...over,
});

const trial = (over: Partial<ProposalTrial> & { id: string; foodNames: string[] }): ProposalTrial => ({
  kind: 'trial',
  startedOn: '2026-07-20',
  endedOn: null,
  active: true,
  vetVisitId: null,
  visitOrigin: null,
  ...over,
});

const line = (text: string): SummaryLine => ({ text, pointer: { source: 'notes', start: 0, end: text.length } });

const input = (over: Partial<ProposalInput>): ProposalInput => ({
  visitId: VISIT,
  visits,
  proposals: [],
  decided: [],
  courses: [],
  trials: [],
  stale: false,
  ...over,
});

describe('proposalRows: a medicine against the courses on record', () => {
  it('nothing on record: the row opens the medicine form (make)', () => {
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')] }));
    expect(r).toMatchObject({ kind: 'course', name: 'Motozol', action: 'make', badge: null, itemId: null, waiting: false });
  });

  it('a course on record by its own, generic or brand name: offered as a link, never a second course', () => {
    for (const names of [['Motozol'], ['ear drops', 'Motozol'], ['my ear med', null, 'MOTOZOL.']]) {
      const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses: [course({ id: 'c1', names })] }));
      expect(r).toMatchObject({ action: 'add', badge: 'on_record', itemId: 'c1' });
      expect(r.verdict?.allowed).toBe(true);
    }
  });

  it('G1: "Pred" never resolves to a course named prednisolone, and no substring matches', () => {
    const courses = [course({ id: 'c1', names: ['prednisolone', 'prednisolone', 'Pediapred'] })];
    const [r] = proposalRows(input({ proposals: [proposal('Pred')], courses }));
    expect(r.action).toBe('make');
    expect(r.itemId).toBeNull();
  });

  it('a course already on this visit shows how it got there, and offers nothing', () => {
    const states: [string | null, string][] = [['summary_made', 'saved_here'], ['summary_added', 'linked'], [null, 'you_set_it']];
    for (const [origin, badge] of states) {
      const courses = [course({ id: 'c1', names: ['Motozol'], vetVisitId: VISIT, visitOrigin: origin })];
      const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses }));
      expect(r).toMatchObject({ badge, action: null, itemId: 'c1' });
    }
  });

  it('G1: a course that ended before the visit is named and never reopened; the row offers a new one', () => {
    // Team call, CUL-3037: mock G1 (ratified) on the real Sep 16 record. Was "no action" in PR-15.
    const courses = [course({ id: 'c1', names: ['Motozol'], startedOn: '2026-06-01', endedOn: '2026-07-01', active: false })];
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses }));
    expect(r).toMatchObject({ action: 'make', badge: null, itemId: 'c1' });
    expect(r.verdict && claimLine(r.verdict, '2026-09-16', (d) => d)).toBe('Started 2026-06-01, ended before this visit');
  });

  it('an ended course beside one the rule refuses for another reason: nothing is offered', () => {
    const courses = [
      course({ id: 'c1', names: ['Motozol'], startedOn: '2026-06-01', endedOn: '2026-07-01', active: false }),
      course({ id: 'c2', names: ['Motozol'], vetVisitId: 'visit-nov14', startedOn: '2026-11-14' }),
    ];
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses }));
    expect(r.action).toBeNull();
  });

  it('a trial is never made, even when its only match ended before the visit', () => {
    const trials = [trial({ id: 't1', foodNames: ['Hydrolyzed Diet HA'], startedOn: '2026-05-01', endedOn: '2026-06-01', active: false })];
    const rows = proposalRows(input({ decided: [line('Keep feeding Hydrolyzed Diet HA.')], trials }));
    expect(rows[0]?.action ?? null).toBeNull();
  });

  it('a course on another visit is refused, never moved by a proposal', () => {
    const courses = [course({ id: 'c1', names: ['Motozol'], vetVisitId: 'visit-nov14', startedOn: '2026-11-14' })];
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses }));
    expect(r.action).toBeNull();
    expect(r.verdict).toMatchObject({ allowed: false, reason: 'on_other_visit' });
  });

  it('two courses of the drug could both be added: ambiguous, neither offered', () => {
    const courses = [course({ id: 'c1', names: ['Motozol'] }), course({ id: 'c2', names: ['Motozol'], startedOn: '2026-09-20' })];
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses }));
    expect(r).toMatchObject({ ambiguous: true, action: null, itemId: null });
  });

  it('rule 5: before the course read answers, the row waits with no action', () => {
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], courses: null }));
    expect(r).toMatchObject({ waiting: true, action: null, badge: null });
    expect(anyActionLeft([r])).toBe(true);
  });

  it('rule 6: out of date, each action stays and is disabled; the words stay', () => {
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')], stale: true }));
    expect(r).toMatchObject({ action: 'make', disabled: 'stale', quote: 'Start Motozol.' });
  });

  it('a row never carries more than the proposal gave: no dose, date or length field', () => {
    const [r] = proposalRows(input({ proposals: [proposal('Motozol')] }));
    expect(Object.keys(r).sort()).toEqual(['action', 'ambiguous', 'badge', 'disabled', 'itemId', 'key', 'kind', 'name', 'pointer', 'quote', 'verdict', 'waiting']);
  });
});

describe('proposalRows: a trial named in a decided line', () => {
  const trials = [trial({ id: 't1', foodNames: ['Hill\'s z/d', 'rabbit'] })];

  it('a decided line naming the trial food in full offers the link', () => {
    const rows = proposalRows(input({ decided: [line("Stay on Hill's z/d for 4 more weeks.")], trials }));
    expect(rows).toEqual([expect.objectContaining({ kind: 'trial', itemId: 't1', action: 'add', badge: 'on_record', name: "Hill's z/d" })]);
  });

  it('a one-word food name never matches: "rabbit" is a protein, not the trial', () => {
    expect(proposalRows(input({ decided: [line('Vomiting continues on rabbit only.')], trials }))).toEqual([]);
  });

  it('a trial is never made from a summary: no match, no row', () => {
    expect(proposalRows(input({ decided: [line('Switch to a new diet.')], trials }))).toEqual([]);
  });

  it('a removed line offers nothing; nothing before the trial read answers', () => {
    const removed: SummaryLine = { text: "Stay on Hill's z/d.", pointer: { source: 'notes', start: 0, end: 0, removed: true } };
    expect(proposalRows(input({ decided: [removed], trials }))).toEqual([]);
    expect(proposalRows(input({ decided: [line("Stay on Hill's z/d.")], trials: null }))).toEqual([]);
  });
});

describe('anyActionLeft (rule 4: the heading once nothing can act)', () => {
  it('false once every row is settled', () => {
    const courses = [course({ id: 'c1', names: ['Motozol'], vetVisitId: VISIT, visitOrigin: 'summary_made' })];
    expect(anyActionLeft(proposalRows(input({ proposals: [proposal('Motozol')], courses })))).toBe(false);
  });
});

describe('decodeProposals', () => {
  const ok = proposal('Motozol');
  it('takes a well formed list', () => {
    expect(decodeProposals([ok])).toEqual([ok]);
    expect(decodeProposals([])).toEqual([]);
  });

  it('drops the whole list on any malformed proposal, an extra field above all', () => {
    for (const bad of [
      [{ ...ok, dose: '5 mg' }],
      [{ ...ok, started_on: '2026-09-16' }],
      [{ ...ok, kind: 'trial' }],
      [{ ...ok, name: '' }],
      [{ ...ok, pointer: { source: 'file', document_id: 'd' } }],
      [{ ...ok, pointer: { ...ok.pointer, removed: true } }],
      [{ ...ok, pointer: { ...ok.pointer, page: 2 } }],
      [{ ...ok, name: 'Pred 5 mg' }],
      [{ ...ok, name: 'steroid' }],
      [{ ...ok, name: 'Clavamox tomorrow' }],
      [ok, null],
      'Motozol',
    ]) {
      expect(decodeProposals(bad)).toBeNull();
    }
  });

  it('a malformed list never fails the summary: it is dropped and the summary still draws', () => {
    const summary = {
      headline: { text: 'Your visit' }, calls: [], scan: [], tally: [], found: [], decided: [], empty: null,
      notesNotRead: null, questions: [], files: [], noted: [], gaps: null, footer: 'f', card: { headline: 'h', callQuote: null, tally: [] },
      proposals: [{ ...ok, dose: '5 mg' }],
    };
    const r = decodeResponse({ ok: true, summary });
    expect(r.kind).toBe('summary');
    expect(r.kind === 'summary' && 'proposals' in r.summary).toBe(false);
    const good = decodeResponse({ ok: true, summary: { ...summary, proposals: [ok] } });
    expect(good.kind === 'summary' && good.summary.proposals).toEqual([ok]);
  });
});

describe('medicineNameKey (Class A, convergent)', () => {
  it('f(f(x)) === f(x) over a cross product of spellings', () => {
    const parts = ['Apoquel', ' apoquel', 'APOQUEL.', 'Prednisolóne', "Hill’s", 'Proviable  DC', '(Cerenia)', '-x-'];
    for (const a of parts) for (const b of parts) {
      const x = `${a}${b}`;
      expect(medicineNameKey(medicineNameKey(x))).toBe(medicineNameKey(x));
    }
  });

  it('folds case, accents, spacing and edge punctuation only', () => {
    expect(medicineNameKey(' APOQUEL. ')).toBe('apoquel');
    expect(medicineNameKey('Prednisolóne')).toBe('prednisolone');
    expect(medicineNameKey('Pred')).not.toBe(medicineNameKey('prednisolone'));
  });
});
