// A build note that says enough to start (ready.test.ts).
import type { Mutant } from '../mutants.ts';

const F = 'ready.ts';
export const READY: Mutant[] = [
  { check: 'an unread note is said as unread', file: F, from: 'if (row.noteUnread) return [', to: 'if (false) return [' },
  { check: 'a row with no Done when is a gap', file: F, from: 'if (!DONE_WHEN.test(row.note)) why.push', to: 'if (false) why.push' },
  { check: 'a row with no verify line is a gap', file: F, from: 'if (!VERIFY.test(row.note)) why.push', to: 'if (false) why.push' },
  { check: 'a tangled note is a gap', file: F, from: 'if (row.noteTangled) why.push', to: 'if (false) why.push' },
  { check: 'a mode nobody wrote is a gap', file: F, from: 'if (gate.modeGuessed) why.push', to: 'if (false) why.push' },
  { check: 'a placeholder is no line', file: F, from: '(?!(?:yet|tbd|tbc|todo|unknown|none|pending|later|n\\/a|not|to be)(?![a-z0-9]))', to: '' },
  { check: 'nor is a mark', file: F, from: '[^\\s?.…—–)\\]]`;', to: '\\S`;' },
  { check: "nor is the next field's label", file: F, from: '(?!(?:Done when|Verify(?: with)?|Mode|Merge gate|GA gate|Hotspots?|Files?|Forks?|Migration|Repo|Spec|Legal|Team|Why)[*_]*:)', to: '' },
  { check: 'Done when may open a sentence', file: F, from: '|(?:^|[.;!?][*_)"\'”’]*\\s+)[*_]*Done when[*_]*(?=\\s))` + FILLED', to: ')` + FILLED' },
  { check: 'only a sentence', file: F, from: '|(?:^|[.;!?][*_)"\'”’]*\\s+)[*_]*Done when[*_]*(?=\\s))` + FILLED', to: '|[*_]*Done when[*_]*(?=\\s))` + FILLED' },
  { check: 'Verify: is a verify line', file: F, from: '\\bVerify(?: with)?:` + FILLED', to: '\\bVerify with:` + FILLED' },
  { check: 'a wait in the note is a gap', file: F, from: 'if (wait) why.push', to: 'if (false) why.push' },
  { check: 'a wait opens any sentence of it', file: F, from: '(?:^|[.;!?:][*_)"\'”’]*\\s+|\\s[*+-]\\s+|\\n\\s*)', to: '(?:^|\\s[*+-]\\s+|\\n\\s*)' },
  { check: 'a wait opens any bullet of it', file: F, from: '(?:^|[.;!?:][*_)"\'”’]*\\s+|\\s[*+-]\\s+|\\n\\s*)', to: '(?:^|[.;!?:][*_)"\'”’]*\\s+|\\n\\s*)' },
  { check: 'and only there', file: F, from: '(?:^|[.;!?:][*_)"\'”’]*\\s+|\\s[*+-]\\s+|\\n\\s*)', to: '(?:^|\\s+)' },
  { check: 'a link in a wait is printed by its words', file: F, from: '.replace(/\\]\\([^)]*\\)/g, \']\')', to: '' },
  { check: 'a title that says held is a gap', file: F, from: "if (HELD.test(row.what ?? '')) why.push", to: 'if (false) why.push' },
  { check: 'a struck title is held', file: F, from: 'const HELD = /~~|', to: 'const HELD = /' },
  { check: 'the bracket may be square, and the words bold', file: F, from: '[(\\[][\\s*_]*(?:on hold', to: '\\((?:on hold' },
  { check: 'a title that only uses the word is not', file: F, from: '[(\\[][\\s*_]*(?:on hold', to: '\\b(?:on hold' },
];
