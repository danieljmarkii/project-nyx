// The candidate merge rule's replay (CUL-2993): two fixture PRs through both columns, then
// the readers the verdict rests on. A verdict that cannot be read is held, never PASS.

import { adversarialLine, candidateMerge, lastVerdict, namedReviews, outsidePlan, readReviews, replayRow } from './candidateMerge.ts';

const OPEN_RELEASE = { shipped: false, reconfirmed: null };

const PLAN = [
  '**Plan** — PR-99, the notes field. Waiting on the PM\'s go.',
  '',
  '**Files.** Edited: `components/vetvisits/NotesField.tsx`, `hooks/useNotesDraft.ts`, each with a co-located test; `BookingMenuSheet.tsx`.',
  '',
  '**Reviews.** `adversarial-reviewer` on the notes path, `code-reviewer`.',
].join('\n');

const FILES = ['components/vetvisits/NotesField.tsx', 'components/vetvisits/NotesField.test.tsx', 'hooks/useNotesDraft.ts', 'components/vetvisits/BookingMenuSheet.tsx', 'docs/sessions/2026-12-06-x.md'];
const LINES = [{ file: 'components/vetvisits/NotesField.tsx', line: "  placeholder: 'Anything to raise with the vet'," }];

const passingBody = [
  '## Definition of Done',
  'Acceptance criteria: pass',
  'Adversarial: two passes, the cap. Pass 1 at abc1234: BROKEN, a stale draft over a newer one; fixed. Pass 2 at def5678: PASS on everything this PR changes.',
  'Engineer ✓ (`code-reviewer` ship-ready at def5678).',
].join('\n');

const brokenBody = [
  '## Definition of Done',
  'Adversarial: two passes, the cap. Pass 1 at abc1234 BROKEN (stale rows drawn as current). Pass 2 at def5678 BROKEN (notes from another editor overwritten). Both fixed at 9999999, **which no adversarial pass has read**.',
  '`code-reviewer`: no blocking bug.',
].join('\n');

describe('two fixture PRs, today beside the candidate', () => {
  it('a PR inside its plan whose named reviews ended PASS merges itself under the candidate; today holds it on its product paths', () => {
    const r = replayRow({ files: FILES, changedLines: LINES, deploys: [], labels: ['Gate: clinical'], body: passingBody, plan: PLAN, release: OPEN_RELEASE });
    expect(r.today.verdict).toBe('held');
    expect(r.today.reasons.join('\n')).toMatch(/components\/vetvisits\/NotesField.tsx: clinical surface \(by name\)/);
    expect(r.today.reasons).toContain('a named issue is labelled Gate: clinical');
    expect(r.candidate).toMatchObject({ verdict: 'open', reasons: [], outside: [] });
    expect(r.candidate.reviews.map((x) => [x.review, x.verdict])).toEqual([
      ['adversarial-reviewer', 'PASS'],
      ['code-reviewer', 'PASS'],
    ]);
  });

  it('the same PR whose last adversarial pass came back BROKEN holds under the candidate too, fix or no fix', () => {
    const r = replayRow({ files: FILES, changedLines: LINES, deploys: [], labels: [], body: brokenBody, plan: PLAN, release: OPEN_RELEASE });
    expect(r.today.verdict).toBe('held');
    expect(r.candidate.verdict).toBe('held');
    expect(r.candidate.reasons).toEqual(['review adversarial-reviewer: its last pass ended BROKEN']);
  });
});

describe('what the candidate still holds, and what it stops holding', () => {
  const pass = (files: string[], over: Partial<Parameters<typeof candidateMerge>[0]> = {}) =>
    candidateMerge({ files, deploys: [], body: passingBody, plan: PLAN.replace('`BookingMenuSheet.tsx`.', `\`BookingMenuSheet.tsx\`, ${files.map((f) => `\`${f}\``).join(', ')}.`), release: OPEN_RELEASE, ...over });

  it('a migration holds until `apply`, the gate\'s own files and rule 5 hold, inside the plan or not', () => {
    expect(pass(['supabase/migrations/129_x.sql']).reasons).toEqual(['supabase/migrations/129_x.sql: rule 2, a migration holds until the PM types `apply`']);
    expect(pass(['scripts/steward/selfMerge.ts']).reasons).toEqual(["scripts/steward/selfMerge.ts: rule 1, the gate's own files"]);
    expect(pass(['.claude/skills/clinical-guardrails/SKILL.md']).verdict).toBe('held');
    expect(pass(['guards/symptomLists.test.ts']).reasons[0]).toMatch(/rule 5, a guard/);
    expect(pass(['docs/nyx-diet-trial-requirements.md']).reasons[0]).toMatch(/rule 5, a spec or doc/);
  });

  it('a clinical product path, a clinical Edge Function and a deploy before 1.2.0 stop holding by themselves', () => {
    expect(pass(['lib/signalCopy.ts', 'supabase/functions/generate-signal/detection.ts'], { deploys: ['generate-signal'] }).verdict).toBe('open');
  });

  it('a deploy under the 1.2.0 checkpoint, or one unread, holds', () => {
    expect(pass(['lib/x.ts'], { deploys: ['ask'], release: { shipped: true, reconfirmed: null } }).verdict).toBe('held');
    expect(pass(['lib/x.ts'], { deployUnread: 'main owes a deploy' }).verdict).toBe('held');
  });

  it('no plan, no body, or nothing landed holds', () => {
    expect(pass(['lib/x.ts'], { plan: null }).verdict).toBe('held');
    expect(pass(['lib/x.ts'], { body: null }).reasons.join('\n')).toMatch(/body was not read/);
    expect(pass([]).verdict).toBe('held');
  });

  it('a file the plan did not name holds; a session record rides free', () => {
    const r = candidateMerge({ files: [...FILES, 'lib/sync.ts'], deploys: [], body: passingBody, plan: PLAN, release: OPEN_RELEASE });
    expect(r).toMatchObject({ verdict: 'held', outside: ['lib/sync.ts'], reasons: ["outside the plan's files: lib/sync.ts"] });
  });
});

describe('the readers', () => {
  it('reads the last pass, whichever order the body tells them in', () => {
    expect(lastVerdict('Adversarial: PASS on pass 2 of 2 at 4a794f2c. Pass 1 broke five quiet paths.')).toBe('PASS');
    expect(lastVerdict('Adversarial: BROKEN at 1c50604 on pass 2 of 2 (a failed trial read).')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: 2 passes. Pass 1 at a: FAIL, x; fixed. Pass 2 at b: FAIL, y; fixed, not re-reviewed.')).toBe('FAIL');
    expect(lastVerdict('Adversarial: two passes. Pass 1 at a: held. Pass 2 at b: held; it dropped a clear (QUIET), fixed. No third pass.')).toBe('BROKEN');
    expect(lastVerdict('**Adversarial verdict, two passes (at `b9e05`): HOLDS.**\n   - Pass 2 found one LOUD doubled row, also fixed.')).toBe('PASS');
  });

  it('never reads PASS where it cannot place a verdict', () => {
    expect(lastVerdict('Adversarial: two passes. Pass 2: the alert said the wrong thing; copy fixed.')).toBe('unread');
    expect(lastVerdict('Adversarial verdict (two passes):\n   - The first pass: PASS on every path in the brief.')).toBe('unread');
    expect(lastVerdict('Adversarial: N/A — no clinical logic changed')).toBe('N/A');
  });

  it('takes the DoD line, not a bullet that opens with the word', () => {
    const body = '- Adversarial pass 1 found that the skip left the choice stored, so the face says once per spell: "kept"\n\nAdversarial: PASS at 62e1d89.';
    expect(adversarialLine(body)).toBe('Adversarial: PASS at 62e1d89.');
  });

  it('a named review with no verdict in the body holds; a privacy pass named as the adversarial one counts as the privacy reviewer', () => {
    expect(readReviews('Adversarial: PASS at a.', PLAN).find((r) => r.review === 'code-reviewer')?.verdict).toBe('no verdict');
    expect(readReviews('Adversarial: `rls-privacy-reviewer` PASS at 088e6928.', null)).toEqual([expect.objectContaining({ review: 'rls-privacy-reviewer', verdict: 'PASS' })]);
  });

  it('names the reviews from the plan\'s Reviews part, and every reviewer when it has none', () => {
    expect(namedReviews(PLAN)).toEqual(['adversarial-reviewer', 'code-reviewer']);
    expect(namedReviews('**Plan** Files: `lib/x.ts`. Verify: `rls-privacy-reviewer`.')).toEqual(['rls-privacy-reviewer']);
  });

  it('a co-located test of a named file is inside the plan; a test of another file is not', () => {
    expect(outsidePlan(['hooks/useNotesDraft.test.ts', 'app/vet-visits/[id].booked.test.tsx'], '**Files.** `hooks/useNotesDraft.ts`, `app/vet-visits/[id].tsx`')).toEqual([]);
    expect(outsidePlan(['lib/other.test.ts'], '**Files.** `hooks/useNotesDraft.ts`')).toEqual(['lib/other.test.ts']);
    // A folder in the plan's prose opens nothing in it (#1634's plan: "both in `lib/`").
    expect(outsidePlan(['lib/trialRecheck.test.ts'], '**Files touched (2, both in `lib/`):**\n- `lib/rundown.ts`')).toEqual(['lib/trialRecheck.test.ts']);
  });

  // The first adversarial pass (2026-12-06, at 39a61ccba): each of these read quieter than an honest reading.
  it('a PASS beside a QUIET residual, a break in a second sentence, or an unnumbered re-run is never PASS', () => {
    expect(lastVerdict('Adversarial: two passes, the cap. Pass 2 at 9a983ef5: PASS on everything this PR changes. One QUIET residual stands, stated above.')).toBe('unread');
    expect(lastVerdict('**Adversarial verdict, two passes (at `b9e0570`): HOLDS.**\n   - **Residual, QUIET and bounded:** a page left open takes the ask late. Filed in Linear.')).toBe('unread');
    expect(lastVerdict('Adversarial: two passes. Pass 2 at b: the decline flag HOLDS, and it broke the cat branch (QUIET).')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: two passes. Pass 2 at b: PASS on the flag. Pass 2 also found the cat branch BROKEN.')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: Pass 1 at a: PASS. The second, at b, came back BROKEN.')).toBe('unread');
    expect(lastVerdict('Adversarial: PASS at a; re-run at b: BROKEN (QUIET).')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: N/A for the detector; run anyway: pass 1 BROKEN (QUIET).')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: Pass 1 PASS. Pass 2 BROKEN. A third pass was not run.')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: Pass 2 at b did not PASS.')).toBe('BROKEN');
  });

  it('reads the DoD\'s line, not a later bullet, and carries an unindented Pass line under it', () => {
    const body = '## Definition of Done\nAdversarial: two passes. Pass 2 at b: BROKEN (QUIET).\nQA script: below\n\n## Along the way\n- Adversarial pass 1\'s cat case: kept as a test, PASS on re-read.';
    expect(lastVerdict(adversarialLine(body) ?? '')).toBe('BROKEN');
    expect(lastVerdict(adversarialLine('Adversarial: PASS on pass 1 at a.\nPass 2 at b: BROKEN.') ?? '')).toBe('BROKEN');
  });

  it('a privacy pass in the adversarial line does not stand in for a named adversarial review, and a skipped review is no verdict', () => {
    const plan = '**Reviews.** `adversarial-reviewer` and `rls-privacy-reviewer`.';
    const r = readReviews('Adversarial: `rls-privacy-reviewer` PASS at a; `adversarial-reviewer` not run.', plan);
    expect(r.find((x) => x.review === 'adversarial-reviewer')?.verdict).toBe('no verdict');
    expect(readReviews('Adversarial: PASS at a.\n`code-reviewer` skipped; the adversarial PASS covers the diff.', '**Reviews.** `code-reviewer`.').find((x) => x.review === 'code-reviewer')?.verdict).toBe('no verdict');
  });

  it('an empty Reviews part, or a bold list item in it, still names the plan\'s reviewers; a plan naming none holds', () => {
    expect(namedReviews('**Reviews.**\n\n- `adversarial-reviewer` on the path')).toEqual(['adversarial-reviewer']);
    expect(namedReviews('**Reviews.**\n- **Adversarial pass** on the decline flag')).toEqual(['adversarial-reviewer']);
    const r = candidateMerge({ files: ['lib/x.ts'], deploys: [], body: 'Adversarial: PASS at a.', plan: '**Files.** `lib/x.ts`', release: OPEN_RELEASE });
    expect(r.reasons).toEqual(['the plan names no review (whether a row may merge with none waits on the PM)']);
  });

  it('untouched lines, read lists and a root path\'s look-alikes name nothing', () => {
    const plan = '**Files.** Edited: `lib/getReady.ts`, `lib/sync.ts`. Nothing in `lib/visitDayPlan.ts`, `lib/vetVisits.ts`.\n\n**What I read on main.** `lib/readCopy.ts`, `phrasing.ts`.';
    expect(outsidePlan(['lib/visitDayPlan.ts', 'lib/readCopy.ts', 'supabase/functions/generate-signal/phrasing.ts', 'supabase/functions/ask/lib/sync.ts', 'lib/getReady.test.fixture.ts'], plan)).toEqual([
      'lib/visitDayPlan.ts',
      'lib/readCopy.ts',
      'supabase/functions/generate-signal/phrasing.ts',
      'supabase/functions/ask/lib/sync.ts',
      'lib/getReady.test.fixture.ts',
    ]);
    expect(outsidePlan(['lib/getReady.ts', 'lib/getReady.test.ts', 'lib/sync.ts'], plan)).toEqual([]);
    // No Files part: the whole plan, but for what it read or left alone.
    const prose = '**Plan**\n**Approach.** Edit `lib/x.ts`.\n\n**What I read on main**\n- `lib/y.ts`\n\n**Not touched:** `lib/z.ts`.';
    expect(outsidePlan(['lib/x.ts', 'lib/y.ts', 'lib/z.ts'], prose)).toEqual(['lib/y.ts', 'lib/z.ts']);
  });

  // The second adversarial pass (2026-12-06, at fcf01f131): nearby wording that still read quieter.
  it('reads lower-case quiet, the loudest word in a sentence, and an N/A that goes on to FAIL', () => {
    expect(lastVerdict('Adversarial: two passes. Pass 2 at b: PASS. One quiet residual stands.')).toBe('unread');
    expect(lastVerdict('Adversarial: PASS on sync, FAIL on session.')).toBe('FAIL');
    expect(lastVerdict('Adversarial: N/A for the detector; run anyway: FAIL on the cat case.')).toBe('FAIL');
    expect(readReviews('Adversarial: PASS at a.\n`pm-feature-review`: Booked face SHIP-SHAPED, Today face NEEDS-WORK.', '**Reviews.** `pm-feature-review`.').find((x) => x.review === 'pm-feature-review')?.verdict).toBe('BROKEN');
    expect(readReviews('Adversarial: PASS at a.\n`vet-report-cold-read`: page 1 CLINIC-READY, page 2 NOT READY.', '**Reviews.** `vet-report-cold-read`.').find((x) => x.review === 'vet-report-cold-read')?.verdict).toBe('FAIL');
  });

  it('never lends an earlier pass\'s PASS to a last pass with no verdict, and reads "not re-reviewed" as not run', () => {
    expect(lastVerdict('Adversarial: Pass 1 at a: PASS. Pass 2 at b: the alert said the wrong thing; copy fixed.')).toBe('unread');
    expect(lastVerdict('Adversarial: Pass 1 PASS. Pass 2 did not pass.')).toBe('BROKEN');
    expect(lastVerdict('Adversarial: two passes. Pass 2 at b: PASS. The fix at c was not re-reviewed (cap).')).toBe('unread');
    expect(readReviews('Adversarial: PASS at a.\n`code-reviewer` deferred; the adversarial PASS covers the diff.', '**Reviews.** `code-reviewer`.').find((x) => x.review === 'code-reviewer')?.verdict).toBe('no verdict');
  });

  it('a second pass after a blank line, a sibling bullet or a later residual makes the DoD line louder, never quieter', () => {
    const read = (body: string) => readReviews(body, '**Reviews.** `adversarial-reviewer`.').find((x) => x.review === 'adversarial-reviewer')?.verdict;
    expect(read('Adversarial: Pass 1 at a: PASS.\n\nPass 2 at b: BROKEN (QUIET).')).toBe('BROKEN');
    expect(read('- Adversarial: PASS at a.\n- Pass 2 at b: FAIL')).toBe('FAIL');
    expect(read('Adversarial: PASS at a.\n\n## Residual\nThe adversarial reviewer\'s QUIET finding on the cat branch stands: BROKEN for cats.')).toBe('BROKEN');
    expect(read('`code-reviewer`: no blocking bug at a. A second `code-reviewer` run at b found a race.\nAdversarial: PASS at a.')).toBe('PASS');
    expect(readReviews('`code-reviewer`: no blocking bug at a. A second `code-reviewer` run at b found a blocking race; fixed.', '**Reviews.** `code-reviewer`.').find((x) => x.review === 'code-reviewer')?.verdict).toBe('unread');
  });

  it('a file the plan says it will not change, or names only in a fork\'s options or a Not-in-this-row part, is outside it', () => {
    for (const plan of [
      '**Files.** `lib/x.ts`. `lib/db.ts` is not changed.',
      '**Files.** `lib/x.ts`. `lib/db.ts` stays out of this row.',
      '**Files.** `lib/x.ts`.\n\n**Not in this row:** `lib/db.ts`.',
      '**Files.** `lib/x.ts`.\n- **Options:** (1) fix `lib/db.ts` here (2) file it',
      '**Files.** `lib/x.ts`.\n\n### Not touched\n- `lib/db.ts`',
    ])
      expect(outsidePlan(['lib/x.ts', 'lib/db.ts'], plan)).toEqual(['lib/db.ts']);
  });
});

