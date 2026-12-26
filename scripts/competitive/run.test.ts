// What stops a /landscape run from being printed, how its cards are graded later, and the
// two printers (CUL-3346). Each check is proven by breaking one thing in a run that passes.

import * as fs from 'fs';
import * as path from 'path';

import { tally, type Coding } from './features.ts';
import { bars, renderBrief, renderPage, type Facts } from './render.ts';
import { checkLedger, checkRun, grade, gradeLine, kickoff, type Card, type Known, type LedgerEntry, type Run } from './run.ts';

const card = (over: Partial<Card> = {}): Card => ({
  id: 'CR-90', kind: 'Quick win', title: 'Send the family the food list', moment: 'Grandma has a biscuit.', who: '3 of 9 trackers.', size: '1 PR.',
  saw: [{ text: 'A baby log does it.', url: 'https://example.com/a', date: '2026-11-21', opened: true }],
  want: '23 reviews praise it.', have: 'The list exists.', proof: ['lib/dietTrial.ts'], change: '', small: 'A share button.', later: '', never: ['Call a food "safe"'],
  risk: 'That it goes stale.', test: 'Send yours.', decisions: ['Date it? Recommended: yes.'], done: ['It shares.', 'It is dated.'], sure: 'High.', read: ['lib/dietTrial.ts'], deliver: 'code', ...over,
});
const run = (over: Partial<Run> = {}): Run => ({
  date: '2026-12-23', issue: { text: 'CUL-1', url: 'https://linear.app/x/issue/CUL-1' }, brief: 'docs/brief.md', title: 'Competitive run, test', headline: 'One thing to start', lede: 'A lede.', coding: '2026-12-23', since: null,
  calls: [{ title: 'Which first?', decides: 'The first kickoff.', options: [{ label: 'This.', why: 'Smallest.', pick: true }, { label: 'That.', why: 'Bigger.' }], after: 'The rest wait.' }],
  stakes: [{ feature: 'weight', label: 'Weight', standing: 'live' }, { feature: 'sharing', label: 'Shared with family', standing: 'none' }],
  gaps: [{ feature: 'sharing', owners: 'Praised in 88 reviews.', today: 'Not built.', next: 'Rule it.' }],
  own: [{ verdict: 'It holds', what: 'Two taps to log', proof: 'ran it', where: 'lib/a.ts:1', next: 'Say it.' }],
  aiUse: [{ name: 'Vomit photo read', total: 138, recent: 0, standing: 'Live' }], aiNo: [{ title: 'A health score', text: 'It can look fine.' }], opens: { adjacent: { title: 'Outside', lede: 'x' }, ai: { title: 'AI', lede: 'x' }, own: { title: 'Ours', lede: 'x' } },
  moved: [{ title: 'Dec 21', text: 'A rival changed.' }], cards: [card()], next: [], verdicts: [{ claim: 'c', verdict: 'HOLDS', why: 'opened it' }], sure: [{ title: 'Nobody used a rival', text: 'Listings only.' }], evidence: [], ...over,
});
const coding: Coding = { date: '2026-12-23', codebook: 1, source: '', apps: [1, 2].map((id) => ({ id, name: `App ${id}`, ratings: 0, firstReleased: '2025-01-01', text: 'x', yes: id === 1 ? ['weight', 'sharing'] : ['weight'] })) };
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({ id: 'CR-1', run: '2026-12-23', kind: 'AI', title: 'A card', ruling: 'open', ruled: null, outcome: 'none', ...over });
const known: Known = { tallies: tally(coding), ledger: [], exists: (p) => p === 'lib/dietTrial.ts' };
const facts: Facts = { tallies: known.tallies, drift: null, grade: grade([], '2026-12-23') };

describe('checkRun', () => {
  it('passes a run that holds everything', () => {
    expect(checkRun(run(), known)).toEqual([]);
  });

  it.each<[string, Partial<Card>, string]>([
    ['a card number used by an earlier run', { id: 'CR-7' }, 'ids are never reused'],
    ['a noun for a title', { title: 'Food list' }, 'a claim, not a noun'],
    ['a snippet for evidence', { saw: [{ text: 'Seen in search', url: 'https://x.com', date: 'undated', opened: false }] }, 'search snippet'],
    ['evidence with no link', { saw: [{ text: 'Somewhere', url: '', date: 'undated', opened: true }] }, 'starts with https'],
    ['a link that runs code', { link: { text: 'CUL-1', url: 'javascript:alert(1)' } }, 'starts with https'],
    ['evidence with no date', { saw: [{ text: 'Somewhere', url: 'https://x.com', date: '', opened: true }] }, 'has no date'],
    ['"nobody does this" with no account of the search', { who: 'No tracker we found does this.' }, '"looked" must say how'],
    ['no proof of what we have', { proof: [] }, 'needs a file or an issue'],
    ['a file that is not there', { read: ['lib/gone.ts (WINDOW_DAYS)'] }, 'does not exist'],
    ['an idea from people with nothing about pets', { kind: 'Adjacent' }, 'what differs for a pet'],
    ['no limits', { never: [] }, 'must never do'],
    ['three decisions', { decisions: ['a Recommended: b', 'a Recommended: b', 'a Recommended: b'] }, 'two at most'],
    ['a bare question', { decisions: ['Thoughts?'] }, 'has no recommendation'],
    ['one line of done', { done: ['Works.'] }, 'two to four lines'],
    ['an empty risk', { risk: ' ' }, '"risk" is empty'],
    ['a script in a sketch', { sketch: '<script>x</script>' }, 'holds no script'],
    ['a handler with no space before it', { sketch: '<svg/onload=alert(1)>' }, 'holds no script'],
    ['a picture from elsewhere in a sketch', { sketch: '<p><img src="https://x.com/a.png"></p>' }, 'holds no script'],
    ['a line cited in a file that is not there', { proof: ['lib/gone.ts:12-40'] }, 'does not exist'],
    ['an em dash', { want: 'Owners want it \u2014 badly.' }, 'has a dash'],
  ])('refuses %s', (_name, over, why) => {
    const bad = checkRun(run({ cards: [card(over)] }), { ...known, ledger: [entry({ id: 'CR-7', run: '2026-09-01' })] });
    expect(bad.join('\n')).toContain(why);
    expect(bad).toHaveLength(1);
  });

  it.each<[string, Partial<Run>, string]>([
    ['a common feature with no standing', { stakes: [{ feature: 'weight', label: 'Weight', standing: 'live' }], gaps: [] }, 'sharing is common (1 of 2)'],
    ['a gap with nothing next', { gaps: [] }, 'no row says what is next'],
    ['a run that skipped our own app', { own: [] }, 'part of every run'],
    ['a run no skeptic read', { verdicts: [] }, 'the skeptic has not run'],
    ['a claim the skeptic never answered', { verdicts: [{ claim: 'c', verdict: 'UNATTACKED' as never, why: '' }] }, 'never attacked'],
    ['four calls', { calls: Array.from({ length: 4 }, () => run().calls[0]) }, '3 at most'],
    ['a call with no recommendation', { calls: [{ ...run().calls[0], options: [{ label: 'a', why: '' }] }] }, 'the recommendation'],
    ['an evidence file that is not there', { evidence: [{ text: 'practice', url: 'research/gone.md' }] }, 'docs/research/gone.md does not exist'],
    ['a page link that is not https', { page: 'http://x.com' }, 'starts with https'],
    ['one card twice', { cards: [card(), card()] }, 'used twice'],
  ])('refuses %s', (_name, over, why) => {
    expect(checkRun(run(over), known).join('\n')).toContain(why);
  });

  it('takes a drawing, and a line cited in a file that exists', () => {
    expect(checkRun(run({ cards: [card({ sketch: '<div class="ln"><span style="left:15%">Chicken<br>Dec 23</span></div>', proof: ['lib/dietTrial.ts:12', 'lib/dietTrial.ts (WINDOW), read only'] })] }), known)).toEqual([]);
  });

  it('lets a run print again after its own cards are in the ledger', () => {
    expect(checkRun(run(), { ...known, ledger: [entry({ id: 'CR-90', run: '2026-12-23' })] })).toEqual([]);
  });
});

describe('grade', () => {
  const ledger = [
    entry({ id: 'CR-1', ruling: 'yes', ruled: '2027-01-02', outcome: 'shipped' }),
    entry({ id: 'CR-2', ruling: 'yes', ruled: '2027-01-05' }),
    entry({ id: 'CR-3', ruling: 'no', ruled: '2027-02-20' }),
    entry({ id: 'CR-4', ruling: 'parked', ruled: '2027-01-02', until: '2027-03-01' }),
    entry({ id: 'CR-5' }),
    entry({ id: 'CR-6', run: '2027-02-25' }),
  ];

  it('counts what was ruled, started and shipped, and only judges cards old enough to judge', () => {
    const g = grade(ledger, '2027-03-05');
    expect(g).toMatchObject({ cards: 6, ruled: 4, ruledInTime: 3, oldEnough: 5, started: 1, shipped: 1 });
    expect(gradeLine(g)).toBe('6 cards so far: 4 ruled, 1 started, 1 shipped. 3 of 5 ruled within 30 days.');
  });

  it('does not let one early ruling speak for a run still inside its window', () => {
    const young = [entry({ id: 'CR-1', ruling: 'yes', ruled: '2026-12-24' }), ...[2, 3, 4].map((n) => entry({ id: `CR-${n}` }))];
    expect(gradeLine(grade(young, '2026-12-28'))).toBe('4 cards so far: 1 ruled, 0 started, 0 shipped.');
  });

  it('refuses a ledger that could hide a late card', () => {
    expect(checkLedger(ledger)).toEqual([]);
    expect(checkLedger([entry({ ruling: 'yes' }), entry(), entry({ id: 'CR-2', ruling: 'parked', ruled: '2027-01-02' })])).toEqual([
      expect.stringContaining('the date of the ruling'), expect.stringContaining('twice'), expect.stringContaining('"until"'),
    ]);
  });

  it('names what has gone quiet: unruled, parked past its date, and yes with nothing started', () => {
    expect(grade(ledger, '2027-03-05').due.map((d) => d.slice(0, 40))).toEqual([
      'CR-2 was ruled yes 59 days ago and has n', 'CR-4 was parked until 2027-03-01: A card', 'CR-5 has waited 72 days for a ruling: A ',
    ]);
    expect(grade(ledger, '2027-01-10').due).toEqual([]);
  });

  it('has nothing to say about nothing', () => {
    expect(gradeLine(grade([], '2027-01-01'))).toBe('No earlier cards to grade.');
  });
});

describe('kickoff', () => {
  it('carries the limits, the guess, the test and where the evidence is', () => {
    const text = kickoff(card(), 'docs/brief.md');
    for (const part of ['Mode: DISCOVERY. Card CR-90', 'Read first: lib/dietTrial.ts.', 'Not decided: Date it?', 'Never: Call a food "safe".', 'Test it first: Send yours.', 'Done when: It shares. It is dated.', 'docs/brief.md, card CR-90']) expect(text).toContain(part);
    expect(kickoff(card({ decisions: [], mode: 'BUILD' }), 'x')).not.toContain('Not decided');
  });
});

describe('the page and the brief', () => {
  const page = renderPage(run(), facts, 'body{}');
  const brief = renderBrief(run(), facts);

  it('print the same counts, computed from the coding', () => {
    expect(page).toContain('Culprit has 1 of the 2 most common tracker features');
    expect(brief).toContain('Culprit has 1 of the 2 most common features in full');
    expect(page).toContain('1 of 2 trackers');
    expect(brief).toContain('| Shared with family | 1 (50%) | 0 | 0 | Missing |');
  });

  it('carry each card, its prompt and the audit of our own app', () => {
    for (const out of [page, brief]) for (const part of ['CR-90', 'Mode: DISCOVERY', 'Two taps to log', 'A skeptic attacked 1 claims: 1 held', 'A health score']) expect(out).toContain(part);
    expect(page.match(/data-copy>/g)).toHaveLength(1);
  });

  it('escape what a listing or a review could carry into the page', () => {
    const hostile = renderPage(run({ moved: [{ title: '<img src=x onerror=alert(1)>', text: '"><script>x</script>' }] }), facts, '');
    expect(hostile).not.toContain('<img src=x');
    expect(hostile).not.toContain('<script>x');
  });

  it('keep an issue id on one line, and let every other link wrap', () => {
    const links = page.match(/<a href="https:[^>]*>/g) ?? [];
    const issues = links.filter((l) => l.includes('/issue/'));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.length).toBeLessThan(links.length);
    expect(links.filter((l) => l.includes('white-space:nowrap'))).toEqual(issues);
  });

  it('link every issue id in a sentence, once, and in the prompt a session starts from', () => {
    const r = run({ moved: [{ title: 'Dec 21', text: 'A rule changed.', note: 'Yours to fill in (CUL-12).' }], cards: [card({ read: ['CUL-14'], have: 'See CUL-13.' })], calls: [{ title: 'Ask it?', decides: 'What CUL-15 does.', options: [{ label: 'Yes.', why: 'CUL-16 is small.', pick: true }, { label: 'No.', why: 'It waits.' }], after: 'CUL-17 starts.' }] });
    const [p, b] = [renderPage(r, facts, ''), renderBrief(r, facts)];
    const at = (n: number) => `https://linear.app/projectnyx/issue/CUL-${n}`;
    for (const n of [12, 13, 15, 16, 17]) expect(p).toMatch(new RegExp(`<a href="${at(n)}"[^>]*>CUL-${n}</a>`));
    expect(p).toContain(`Read first: [CUL-14](${at(14)}).`);
    expect(b).toContain(`Yours to fill in ([CUL-12](${at(12)})).`);
    for (const n of [15, 16, 17]) expect(b).toContain(`[CUL-${n}](${at(n)})`);
    expect(b).toContain(`Read first: [CUL-14](${at(14)}).`);
    // The run's own issue was a link already, and stays one link.
    expect(b).toContain('**Issue:** [CUL-1](https://linear.app/x/issue/CUL-1)');
    expect(p).toContain('>CUL-1</a>.</p>');
  });

  it('link only to sections and cards that exist', () => {
    const ids = new Set([...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    const links = [...page.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(6);
    expect(links.filter((l) => !ids.has(l))).toEqual([]);
    const bare = renderPage(run({ calls: [], cards: [card({ kind: 'AI', change: 'x' })] }), facts, '');
    const bareIds = new Set([...bare.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    expect([...bare.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((l) => !bareIds.has(l))).toEqual([]);
  });

  it('put every card in a section, whatever its kind', () => {
    const kinds = ['Quick win', 'Table stakes', 'Adjacent', 'AI', 'Our own app'] as const;
    const all = renderPage(run({ cards: kinds.map((kind, i) => card({ id: `CR-${i + 1}`, kind })) }), facts, '');
    for (let i = 1; i <= kinds.length; i++) expect(all).toContain(`<article class="card" id="CR-${i}">`);
  });

  it('split features most trackers have from the ones only the newest bring', () => {
    const apps = Array.from({ length: 10 }, (_, i) => ({ id: i, name: `A${i}`, ratings: 0, firstReleased: i < 2 ? '2026-12-01' : '2025-01-01', text: 'x', yes: i < 1 ? ['weight', 'data_export'] : ['weight'] }));
    const stakes = [{ feature: 'weight', label: 'Weight', standing: 'live' as const }, { feature: 'data_export', label: 'Data export', standing: 'plan' as const }];
    const b = bars(run({ stakes }), tally({ ...coding, apps }));
    expect([b.common.map((x) => x.feature), b.rising.map((x) => x.feature)]).toEqual([['weight'], ['data_export']]);
  });
});

describe('the committed runs', () => {
  const dir = path.join(__dirname, 'runs');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const ledger = fs.existsSync(path.join(__dirname, 'ledger.json')) ? (JSON.parse(fs.readFileSync(path.join(__dirname, 'ledger.json'), 'utf8')) as LedgerEntry[]) : [];

  it('exist, and each card is in the ledger once', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(checkLedger(ledger)).toEqual([]);
    for (const f of files) {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Run;
      expect(`${r.date}.json`).toBe(f);
      for (const c of r.cards) expect(ledger.find((e) => e.id === c.id)).toMatchObject({ run: r.date, kind: c.kind, title: c.title });
    }
  });

  it('still have the files they were printed from, so each can be printed again', () => {
    for (const f of files) {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Run;
      const needs = [`snapshots/${r.date}.json`, `features/${r.coding}.json`, `../../${r.brief}`, ...(r.since === null ? [] : [`snapshots/${r.since}.json`])];
      expect(needs.filter((n) => !fs.existsSync(path.join(__dirname, n)))).toEqual([]);
    }
  });
});
