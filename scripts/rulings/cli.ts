// The ruling sheet's shell (CUL-2878). The runbook is docs/ruling-sheet.md.
//
//   node --experimental-strip-types scripts/rulings/cli.ts rows <issues.json>
//     A saved read of the `Waiting on PM` label (IssueRead[], each with its comments) →
//     `{ rows, skipped }` to seed the page's `rows` collection, and what was left off, why.
//
//   node --experimental-strip-types scripts/rulings/cli.ts fresh <issues.json> <taps.json>
//     Just before writing: the same plan, but against rows rebuilt from a fresh read of the
//     issues about to be written. Only its writes are applied (docs/ruling-sheet.md step 7).
//
//   node --experimental-strip-types scripts/rulings/cli.ts plan <rows.json> <taps.json>
//     The page's `rows` and `taps` → the Linear writes a sitting makes, as a dry run:
//     each write, each refused tap and why, each untapped row, the agreement by class.
//     Nothing here writes to Linear; the session shows the PM this list first.
//
// Exit 0 when every tap is applied or applicable; 1 when any tap is refused (the session
// asks those rows again); 2 when the input cannot be read.

import * as fs from 'node:fs';
import { agreement, planFromFresh, planWrites, rowsFrom, type IssueRead, type Row, type Tap } from './sheet.ts';

// A file, or a directory of one JSON file per doc (ArtifactData `list` with `out_dir`).
function read<T>(p: string | undefined): T {
  if (!p) throw new Error('missing file argument');
  if (fs.statSync(p).isDirectory()) {
    const files = fs.readdirSync(p).filter((f) => f.endsWith('.json')).sort();
    return files.map((f) => JSON.parse(fs.readFileSync(`${p}/${f}`, 'utf8'))) as T;
  }
  return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
}

// The page's collections come back from ArtifactData as docs; accept both shapes.
function docs<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v.map((d) => (d && typeof d === 'object' && 'data' in d ? (d as { data: T }).data : (d as T)));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.docs)) return docs<T>(o.docs);
    if (Array.isArray(o.rows)) return o.rows as T[];
  }
  throw new Error('expected an array of docs');
}

const [cmd, a, b] = process.argv.slice(2);
try {
  if (cmd === 'rows') {
    console.log(JSON.stringify(rowsFrom(read<IssueRead[]>(a)), null, 2));
  } else if (cmd === 'plan') {
    const rows = docs<Row>(read(a));
    const taps = docs<Tap>(read(b));
    const plan = planWrites(rows, taps);
    console.log(JSON.stringify({ ...plan, agreement: agreement(rows, taps) }, null, 2));
    process.exit(plan.refused.length ? 1 : 0);
  } else if (cmd === 'fresh') {
    const plan = planFromFresh(read<IssueRead[]>(a), docs<Tap>(read(b)));
    console.log(JSON.stringify(plan, null, 2));
    process.exit(plan.refused.length ? 1 : 0);
  } else {
    throw new Error('usage: rows <issues.json> | plan <rows.json> <taps.json> | fresh <issues.json> <taps.json>');
  }
} catch (e) {
  console.error(`ruling sheet: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
}
