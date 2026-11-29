// The PM queue cap's mutants (D4 of CUL-2854, CUL-2877): the count rule and the hold it
// drives, each proven by breaking the source it guards (CLAUDE.md C-18). Same contract as
// mutants.ts, which they join once CUL-2915 (which holds that file) has landed.
//
//   node --experimental-strip-types scripts/dispatch/queueMutants.ts
//
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches
// exactly once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '../..');

type Mutant = { check: string; file: string; from: string; to: string };

const MUTANTS: Mutant[] = [
  // The count rule.
  { check: 'the parked label takes a round off the count', file: 'plan.ts', from: 'if (i.labels.includes(PARKED_UNTIL_TRACK) || i.projectStarted === false)', to: 'if (i.projectStarted === false)' },
  { check: 'an unstarted project takes a round off the count', file: 'plan.ts', from: 'if (i.labels.includes(PARKED_UNTIL_TRACK) || i.projectStarted === false)', to: 'if (i.labels.includes(PARKED_UNTIL_TRACK))' },
  { check: 'a round with no project read still counts', file: 'plan.ts', from: 'i.projectStarted === false)', to: 'i.projectStarted !== true)' },
  { check: 'a parked round is subtracted, not merely reported', file: 'plan.ts', from: '[...ids].filter((id) => !parked.has(id)).length', to: 'ids.size' },
  { check: 'an issue listed twice counts once', file: 'plan.ts', from: '[...ids].filter((id) => !parked.has(id)).length', to: 'items.filter((i) => !parked.has(i.id)).length' },
  { check: 'at the cap is not over it', file: 'plan.ts', from: 'over: actionable > cap', to: 'over: actionable >= cap' },
  { check: 'over the cap is over it', file: 'plan.ts', from: 'over: actionable > cap', to: 'over: actionable > cap + 1' },
  { check: 'the cap is 30', file: 'plan.ts', from: 'export const PM_QUEUE_CAP = 30;', to: 'export const PM_QUEUE_CAP = 31;' },
  // The hold it drives.
  { check: 'over the cap holds a row that brings a decision', file: 'plan.ts', from: 'const brings = queue?.over ? bringsDecision(row, v.gate, v.asks) : [];', to: 'const brings: string[] = [];' },
  { check: 'under the cap holds nothing', file: 'plan.ts', from: 'const brings = queue?.over ? bringsDecision(row, v.gate, v.asks) : [];', to: 'const brings = queue ? bringsDecision(row, v.gate, v.asks) : [];' },
  { check: 'a queue-held row stays ready for a typed go', file: 'plan.ts', from: '      queueHeld.push({ row: v.row, brings });\n', to: '      queueHeld.push({ row: v.row, brings });\n      v.ready = false;\n' },
  { check: 'a plan gate brings a decision', file: 'plan.ts', from: "if (gate.line === 'plan') out.push", to: 'if (false) out.push' },
  { check: 'a discovery row brings a decision', file: 'plan.ts', from: "if (gate.mode === 'DISCOVERY') out.push", to: 'if (false) out.push' },
  { check: 'a pending ruling brings a decision', file: 'plan.ts', from: "if (asks.parts.includes('the pending ruling')) out.push", to: 'if (false) out.push' },
  { check: 'a note naming a ruling brings a decision', file: 'plan.ts', from: 'if (/(?<!\\b(?:no|without|needs no) )\\brulings?\\b/i.test(`${row.what} ${row.note}`)) out.push', to: 'if (false) out.push' },
  { check: 'a note saying it needs no ruling brings none', file: 'plan.ts', from: '/(?<!\\b(?:no|without|needs no) )\\brulings?\\b/i', to: '/\\brulings?\\b/i' },
  { check: 'unattended, an unread queue launches nothing', file: 'fresh.ts', from: "  if (!input.pmQueue) return", to: '  if (false) return' },
];

function suiteGreen(): boolean {
  const r = spawnSync('npx', ['jest', '--silent', 'scripts/dispatch/'], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0;
}

if (!suiteGreen()) {
  console.error('the suite is red before any mutant: fix it first');
  process.exit(1);
}

let failed = 0;
for (const m of MUTANTS) {
  const file = path.join(DIR, m.file);
  const original = fs.readFileSync(file, 'utf8');
  const hits = original.split(m.from).length - 1;
  if (hits !== 1) {
    console.log(`ANCHOR  ${m.check} (${m.file}: matched ${hits} times)`);
    failed++;
    continue;
  }
  try {
    fs.writeFileSync(file, original.replace(m.from, m.to));
    const green = suiteGreen();
    console.log(`${green ? 'SURVIVED' : 'killed  '}  ${m.check}`);
    if (green) failed++;
  } finally {
    fs.writeFileSync(file, original);
  }
}
console.log(`${MUTANTS.length - failed} of ${MUTANTS.length} mutants killed`);
process.exit(failed ? 1 : 0);
