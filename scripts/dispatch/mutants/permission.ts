// A session that sits on a permission prompt (permission.test.ts).
import type { Mutant } from '../mutants.ts';

const F = 'permission.ts';
export const PERMISSION: Mutant[] = [
  { check: "only a dialog's own opening is a permission prompt", file: F, from: '/^\\s*approve or deny\\b/i', to: '/\\b(approve|deny|allow|permission)\\b/i' },
  { check: 'and it opens the text, not a later line of it', file: F, from: '/^\\s*approve or deny\\b/i', to: '/^\\s*approve or deny\\b/im' },
  { check: 'a permission prompt is listed', file: F, from: 'if (text && PERMISSION.test(text)) out.push', to: 'if (false) out.push' },
  { check: 'a blocked child on an unknown wording is listed', file: F, from: "else if (bucket === 'blocked') out.push", to: 'else if (false) out.push' },
  { check: 'a stop never hides a blocked child', file: F, from: "else if (bucket === 'blocked') out.push", to: "else if (bucket === 'blocked' && !input.wakes.some((w) => w.session === l.session)) out.push" },
  { check: 'a launched child missing from needsAction is named', file: F, from: '.filter((s) => !(s in input.needsAction));', to: '.filter(() => false);' },
  { check: "a prompt is this project's", file: F, from: '.filter((l) => l.project === input.alias && l.session)', to: '.filter((l) => l.session)' },
  { check: 'a relaunch reads its session once', file: F, from: '    if (seen.has(session)) continue;\n', to: '' },
  { check: 'one listed twice hides no older one', file: F, from: 'if (seen.has(session)) continue;', to: 'if (seen.has(session)) break;' },
  { check: 'nor does one at work', file: F, from: 'if (!mayWait(bucket)) continue;', to: 'if (!mayWait(bucket)) break;' },
  { check: 'its newest launch names the row', file: F, from: 'new Date(b.at).getTime() - new Date(a.at).getTime());', to: 'new Date(a.at).getTime() - new Date(b.at).getTime());' },
  { check: 'a working or gone session is not read for a prompt', file: F, from: "const mayWait = (bucket?: SessionBucket) => bucket !== 'working' && bucket !== 'gone';", to: 'const mayWait = (_bucket?: SessionBucket) => true;' },
  { check: 'a gone child is not listed', file: F, from: " && bucket !== 'gone';", to: ';' },
  { check: 'a session whose state nobody read may be on a prompt', file: F, from: "=> bucket !== 'working' && bucket !== 'gone';", to: "=> !!bucket && bucket !== 'working' && bucket !== 'gone';" },
  { check: "a launch with no session is nobody's to read", file: F, from: 'l.session && mayWait(input.sessions[l.session])', to: 'mayWait(input.sessions[l.session!])' },
  { check: 'the line says which of the two it is', file: F, from: "p.kind === 'permission' ? 'a permission prompt' : 'blocked'", to: "'a permission prompt'" },
];
