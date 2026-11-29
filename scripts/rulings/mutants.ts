// Proves each check in sheet.test.ts and page.test.ts by breaking the source it guards
// (C-18: a guard is proven by mutation, not by reading the test). Each mutant replaces ONE
// exact string, runs the ruling sheet's suites, expects them RED, and restores the file
// whatever happens.
//
//   node --experimental-strip-types scripts/rulings/mutants.ts
//
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches
// exactly once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '../..');
type Mutant = { check: string; from: string; to: string; file?: string }; // file: repo-relative, default sheet.ts
const PAGE = 'docs/ruling-sheet.html';

const MUTANTS: Mutant[] = [
  // The Done-when checks, on the apply side.
  { check: 'a tap with no option is refused', from: "if (!tap.option) return { ok: false, why: 'no option chosen' };", to: '' },
  { check: 'a never-list tap needs its confirm', from: "if (!iso(tap.confirmedAt)) return { ok: false, why: 'a never-list row needs a confirming tap' };", to: '' },
  { check: 'a never-list row is kept: stakes', from: "neverList: k.kept === 'stakes',", to: "neverList: k.kept === 'scope'," },
  { check: 'a refused tap writes nothing', from: "if (!c.ok) { plan.refused.push({ issue: t.issue, why: c.why }); continue; }", to: "if (!c.ok) plan.refused.push({ issue: t.issue, why: c.why });" },
  { check: 'a write removes the label', from: 'removeLabels: [WAITING_LABEL] });', to: 'removeLabels: [] });' },
  // The Done-when checks, on the page.
  { check: 'the page preselects nothing on a never-list row', file: PAGE, from: "return oneTap(row) ? (row.recommended || null) : null;", to: 'return row.recommended || null;' },
  { check: 'the page fails closed on a missing flag', file: PAGE, from: "return row.neverList === false && row.kept === 'scope';", to: "return !row.neverList && row.kept === 'scope';" },
  { check: 'the page holds a stakes row marked one-tap', file: PAGE, from: "return row.neverList === false && row.kept === 'scope';", to: 'return row.neverList === false;' },
  { check: 'the page needs a choice', file: PAGE, from: "if (!choice) return { ok: false, why: 'Choose an option first.' };", to: '' },
  { check: 'the page needs the confirm tap', file: PAGE, from: 'if (!oneTap(row) && step < 2)', to: 'if (!oneTap(row) && step < 1)' },
  { check: 'the page counts only confirmed never-list taps', file: PAGE, from: 'if (!oneTap(r) && !(t.confirmedAt && t.at && Date.parse(t.confirmedAt) > Date.parse(t.at))) return;', to: '' },
  // Reading the queue.
  { check: 'a design call leaves the sheet', from: "if (i.labels.some((l) => /^gate:\\s*design$/i.test(l.trim()))) { skip(i, 'a design call (Gate: design): needs a mock and a conversation'); continue; }", to: '' },
  { check: 'a round leaves the sheet', from: 'if (ROUND_TITLE.test(i.title))', to: 'if (false)' },
  { check: 'only the label\'s issues are read', from: 'if (!i.labels.includes(WAITING_LABEL))', to: 'if (false)' },
  { check: 'the newest brief wins', from: '(a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)', to: '(a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)' },
  { check: 'a reply is never the brief', from: ".filter((c) => !c.parentId && isBrief(c.body))", to: '.filter((c) => isBrief(c.body))' },
  { check: 'two rulings in one brief leave the sheet', from: 'if (decidings.length !== 1)', to: 'if (decidings.length < 1)' },
  { check: 'two recommendations leave the sheet', from: "if (recommended === 'MANY')", to: 'if (false)' },
  // The gate's other refusals.
  { check: 'an option off the brief is refused', from: 'if (!row.options.some((o) => o.key === tap.option))', to: 'if (false)' },
  { check: 'a changed brief is refused', from: 'if (tap.briefId !== row.briefId)', to: 'if (false)' },
  { check: 'a confirm before the choice is refused', from: 'if (Date.parse(tap.confirmedAt as string) <= Date.parse(tap.at as string))', to: 'if (false)' },
  { check: 'a confirm at the same instant is refused', from: 'if (Date.parse(tap.confirmedAt as string) <= Date.parse(tap.at as string))', to: 'if (Date.parse(tap.confirmedAt as string) < Date.parse(tap.at as string))' },
  { check: 'the gate fails closed on a missing flag', from: "export const oneTap = (row: Pick<Row, 'kept' | 'neverList'>) => row.neverList === false && row.kept === 'scope';", to: "export const oneTap = (row: Pick<Row, 'kept' | 'neverList'>) => !row.neverList;" },
  { check: 'an applied tap is still checked', from: "    const c = checkTap(row, t);\n    if (!c.ok) { plan.refused.push({ issue: t.issue, why: c.why }); continue; }\n    if (t.appliedAt) { plan.applied.push(t.issue); continue; }", to: "    if (t.appliedAt) { plan.applied.push(t.issue); continue; }\n    const c = checkTap(row, t);\n    if (!c.ok) { plan.refused.push({ issue: t.issue, why: c.why }); continue; }" },
  { check: 'a comment carries its marker', from: "    '',\n    markerOf(tap),\n", to: '' },
  { check: 'the brief id carries the text hash', from: 'briefId: `${brief.id}:${hashOf(brief.body)}`,', to: 'briefId: brief.id,' },
  { check: 'a stranded option skips the brief', from: "if (stray) { skip(i, 'an option sits after the options list ended'); continue; }", to: '' },
  { check: 'a blank line stays inside the list', from: "if (!ended && !m && options.length && /^\\s*(\\*\\*\\w|#{1,6}\\s)/.test(lines[i])) ended = true;", to: "if (!ended && !m && options.length && /^\\s*(\\*\\*\\w|#{1,6}\\s|$)/.test(lines[i])) ended = true;" },
  { check: 'a stray must be a new letter', from: 'if (m && !options.some((o) => o.key === m[1])) stray++;', to: 'if (m) stray++;' },
  { check: 'an indented bullet is not an option', from: 'const OPTION_LINE = /^[-*]', to: 'const OPTION_LINE = /^\\s?[-*]' },
  { check: 'a recommendation outside the list skips the brief', from: "if (outside) { skip(i, 'a recommendation sits outside the options list: a second ruling'); continue; }", to: '' },
  { check: 'a second ruling is caught by its words', from: 'if (ANY_RECOMMENDED.test(lines[i]) || SECOND_RULING.test(lines[i])) outside++;', to: 'if (ANY_RECOMMENDED.test(lines[i])) outside++;' },
  { check: 'a heading ends the list', from: "/^\\s*(\\*\\*\\w|#{1,6}\\s)/.test(lines[i])", to: "/^\\s*(\\*\\*\\w)/.test(lines[i])" },
  { check: 'options are lettered in order', from: "if (options.some((o, n) => o.key !== 'abcd'[n]))", to: 'if (false)' },
  { check: 'newer comments are counted', from: '&& c.createdAt > briefAt &&', to: '&& c.createdAt > "9" &&' },
  { check: 'a sheet ruling is not a newer comment', from: '&& !SHEET_RULING.test(c.body)).length;', to: ').length;' },
  { check: 'the fresh plan rebuilds rows from the read', from: 'const plan = planWrites(rows, taps.filter((t) => ids.has(t.issue)));', to: 'const plan = planWrites(rows.map((r) => ({ ...r, kept: "scope" as const, neverList: false })), taps.filter((t) => ids.has(t.issue)));' },
  { check: 'a tap not re-read is refused', from: "for (const t of taps) if (!ids.has(t.issue)) plan.refused.push({ issue: t.issue, why: 'not re-read before the write' });", to: '' },
  { check: 'no recommendation and no conflict skips the brief', from: "if (recommended === null && !CONFLICT.test(brief.body))", to: 'if (false)' },
  { check: 'an applied tap is not written again', from: 'if (t.appliedAt) { plan.applied.push(t.issue); continue; }', to: '' },
  { check: 'two taps for one issue are refused', from: "if (seen.has(t.issue)) { plan.refused.push({ issue: t.issue, why: 'two taps for one issue' }); continue; }", to: '' },
  // Agreement.
  { check: 'agreement skips refused taps', from: 'if (!row || row.recommended === null || !checkTap(row, t).ok) continue;', to: 'if (!row || row.recommended === null) continue;' },
  { check: 'agreement counts the match', from: 'if (t.option === row.recommended) a.agreed++;', to: 'a.agreed++;' },
  { check: 'a read reason beats an uncertain one', from: ".filter((r) => !/uncertain counts as kept/.test(r))", to: '' },
];

function suiteGreen(): boolean {
  const r = spawnSync('npx', ['jest', '--silent', 'scripts/rulings/'], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0;
}

if (!suiteGreen()) {
  console.error('the suite is red before any mutant: fix it first');
  process.exit(1);
}

let failed = 0;
for (const m of MUTANTS) {
  const FILE = m.file ? path.join(ROOT, m.file) : path.join(DIR, 'sheet.ts');
  const original = fs.readFileSync(FILE, 'utf8');
  const hits = original.split(m.from).length - 1;
  if (hits !== 1) {
    console.log(`ANCHOR  ${m.check} (matched ${hits} times)`);
    failed++;
    continue;
  }
  try {
    fs.writeFileSync(FILE, original.replace(m.from, m.to));
    const green = suiteGreen();
    console.log(`${green ? 'SURVIVED' : 'killed  '}  ${m.check}`);
    if (green) failed++;
  } finally {
    fs.writeFileSync(FILE, original);
  }
}
console.log(`${MUTANTS.length - failed} of ${MUTANTS.length} mutants killed`);
process.exit(failed ? 1 : 0);
