// One merge gate, written twice (CUL-3008, ruling A23).
//
// WHY. The steward skill §7 is the gate every session merges on; `/dispatch` step 5 copies
// it into each child's prompt, because a child reads its prompt, not the skill. PR-37
// (CUL-2994) taught `merge-check.sh` to read reviews through `--pr` and `--plan`, and §7
// said so; the template kept naming `--labels` alone, so a child following it word for
// word held a reviewed product PR that could have merged itself. "Keep the two lists
// identical" was a sentence, and the sentence drifted. This makes it a check.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { SHARED } from '../scripts/sweep/prompt';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

// The bullets between two markers, continuation lines joined, whitespace collapsed.
function bullets(text: string, from: string, to: string): string[] {
  const i = text.indexOf(from);
  const j = text.indexOf(to, i + from.length);
  if (i < 0 || j < 0) return [];
  return text
    .slice(i + from.length, j)
    .split(/\n[ \t]*- /)
    .slice(1)
    .map(norm);
}

const STEWARD = bullets(
  read('.claude/skills/steward/SKILL.md'),
  'On a fresh read taken immediately before the merge, never one from before a CI wait:',
  '**A held self merge',
);
const TEMPLATE = bullets(
  read('.claude/commands/dispatch.md'),
  'these holds on a fresh read taken immediately before the merge:',
  'Anything short of that, leave the PR for the PM',
);

describe('the merge gate: the steward skill §7 and the /dispatch child template', () => {
  // Exact, not a floor: one bullet dropped from both copies would pass a floor. A new
  // condition is added to both lists and to this number in the same PR.
  it('both lists were found, all eight conditions in each', () => {
    expect(STEWARD).toHaveLength(8);
    expect(TEMPLATE).toHaveLength(8);
  });

  it('are identical, item for item', () => {
    expect(TEMPLATE).toEqual(STEWARD);
  });

  it('the /sweep prompt, a third copy, carries every bullet', () => {
    const sweep = norm(SHARED.merge);
    for (const b of STEWARD) expect(sweep).toContain(b);
  });

  it('name every flag the check reads reviews through', () => {
    for (const flag of ['--verify', '--labels', '--pr <n>', '--plan <file>']) {
      expect(TEMPLATE.join(' ')).toContain(flag);
    }
  });
});
